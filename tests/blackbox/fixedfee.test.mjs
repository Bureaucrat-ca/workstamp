// A fixed-fee client in the app: the Overview's unbilled amount is the fee accrued to the day the
// account says it is (no "Set rate"), and the invoice's preview is its PDF: the fee line (words,
// dates, share, monthly fee, amount), the work in hours with no amounts, the total.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { after, before, test } from "node:test";
import { accountApi, closeBrowser, idle, page as newPage, sessionOf, signIn, startPlan, startServer, user } from "./harness.mjs";

let u, server, url, api;
const day = (d) => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), d, 10); };
const money = (n) => new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD", currencyDisplay: "narrowSymbol" }).format(n);
const cents = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
// The fee accrued from the 1st to `today` (YYYY-MM-DD), worked out here rather than by the app.
const accrued = (today, year = 400000) => { const [y, m, d] = today.split("-").map(Number); return cents(((year / 12) * d) / new Date(Date.UTC(y, m, 0)).getUTCDate()); };

before(async () => {
  server = await startServer();
  u = user(server);
  u.record({ id: "alpha", cwd: u.work("radium"), start: day(1), minutes: 50, files: ["src/rank.py"] });
  assert.equal(u.ws("assign", "claude-code-alpha", "Radium").code, 0);
  await signIn(server, u, "maya@example.com");
  api = accountApi(server, u);
  assert.equal((await api("PATCH", "/v1/settings", { name: "Maya Lindqvist", currency: "CAD" })).status, 200);
  // A second fixed-fee client with no work at all: its fee is still owed.
  assert.equal((await api("PUT", "/v1/clients/Northstar", { feePerYear: 120000, taxes: [{ name: "HST", rate: 13 }] })).status, 200);
  assert.equal((await api("PUT", "/v1/clients/Radium", { feePerYear: 400000, taxes: [{ name: "HST", rate: 13 }], feeDescription: "Consulting services: backend and ML infrastructure engineering" })).status, 200);
  await startPlan(server, u);
  assert.equal(u.ws("sync").code, 0);
  url = server.url + "/app";
});
after(async () => { server.stop(); await closeBrowser(); });

async function page(opts) {
  const p = await newPage(opts);
  await p.goto(server.url + "/account");
  await p.evaluate((s) => { localStorage.setItem("ws-session", s); localStorage.setItem("ws-consent", "no"); }, sessionOf(u));
  return p;
}

for (const width of [390, 1280]) test(`${width} px: the Overview shows the fee accrued to today as unbilled; the preview's fee and work lines are the PDF's`, async () => {
  const p = await page({ width });
  // The day the account says it is: the one the app's own earnings were counted on.
  const earned = p.waitForResponse((r) => r.url().includes("/v1/earnings"));
  await p.goto(url + "#overview");
  const { today } = await (await earned).json();
  await p.waitForSelector("#ready li.rb");
  const want = money(accrued(today)), both = money(cents(accrued(today) + accrued(today, 120000)));
  assert.ok((await p.textContent("#o-amounts")).includes(both), `the summary's unbilled is ${both}: Radium's and Northstar's fees, both CAD`);
  const row = p.locator("#ready li.rb", { hasText: "Radium" });
  assert.ok((await row.textContent()).includes(want), "Radium's row too");
  assert.equal(await row.locator(".setrate").count(), 0, "a fixed fee is not a missing rate");

  // The invoice for the cycle (the whole month): its preview, then its PDF.
  await row.getByRole("link", { name: "Create Radium's invoice" }).click();
  await p.waitForFunction(() => document.querySelectorAll("#m-fee .line").length >= 1 && document.querySelectorAll("#m-lines .line").length >= 1);
  await idle(p);
  const fee = await p.$$eval("#m-fee .line", (ls) => ls.map((l) => Object.fromEntries(["text", "share", "monthly", "amount"].map((k) => [k, l.querySelector(`.l-${k}`).textContent.trim()]))));
  assert.equal(fee.length, 1);
  assert.match(fee[0].text, /^Consulting services: backend and ML infrastructure engineering.+ to .+/);
  assert.match(fee[0].share, /^(\d+)\/\1$/, "the whole month");
  assert.deepEqual([fee[0].monthly, fee[0].amount], ["$33,333.33", "$33,333.33"]);
  assert.equal(await p.textContent("#m-work-l"), "Work");
  assert.equal(await p.locator("#m-lines .line .l-amount").count(), 0, "no amount on a task line");
  const total = (await p.textContent("#m-total .v")).trim();
  assert.equal(total, "$37,666.66", "33,333.33 + HST 4,333.33");

  const range = { client: "Radium", from: await p.inputValue("#m-from"), to: await p.inputValue("#m-to") };
  const files = (await api("POST", "/v1/documents", { ...range, make: ["invoice"], preview: "files" })).body.files;
  const pdfText = execFileSync("pdftotext", ["-layout", "-", "-"], { input: Buffer.from(files[0].data, "base64") }).toString().replace(/\s+/g, " ");
  for (const v of [fee[0].share, fee[0].monthly, fee[0].amount, "Consulting services: backend and ML infrastructure", total]) assert.ok(pdfText.includes(v), `${v} is on the PDF`);
  const lines = await p.$$eval("#m-lines .line", (ls) => ls.map((l) => [l.querySelector(".l-date").textContent.trim(), l.querySelector(".l-hours").textContent.trim()]));
  for (const [d, h] of lines) assert.ok(pdfText.includes(d) && pdfText.includes(h), `${d} ${h} is on the PDF`);
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, "no sideways scroll");
  // The fee's amount reads on one line (its text's own line boxes), beside its words, on a phone too.
  const amountLines = await p.locator("#m-fee .line .l-amount").first().evaluate((e) => { const r = document.createRange(); r.selectNodeContents(e); return new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size; });
  assert.equal(amountLines, 1, "the fee's amount on one line");
  const [amount, words] = await Promise.all([".l-amount", ".l-text"].map((s) => p.locator(`#m-fee .line ${s}`).first().boundingBox()));
  assert.ok(Math.abs(amount.y - words.y) < 4, "beside the fee's words");
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("390 px: a fixed-fee client with no work: ready to bill; its invoice is the fee and the totals, no Work section, the PDF's", async () => {
  const p = await page({ width: 390 });
  await p.goto(url + "#overview");
  const row = p.locator("#ready li.rb", { hasText: "Northstar" });
  await row.waitFor();
  assert.match(await row.textContent(), /0\.00 h unbilled/);
  await row.getByRole("link", { name: "Create Northstar's invoice" }).click();
  await p.waitForFunction(() => document.querySelectorAll("#m-fee .line").length === 1);
  await idle(p);
  assert.equal(await p.isVisible("#m-none"), true, "no work in these dates, said");
  assert.equal(await p.locator("#m-lines > *").count(), 0, "no work table");
  assert.equal(await p.isVisible("#m-work-l"), false, "no Work heading");
  const amount = (await p.textContent("#m-fee .line .l-amount")).trim();
  assert.equal(amount, "$10,000.00");
  const total = (await p.textContent("#m-total .v")).trim();
  assert.equal(total, "$11,300.00");
  const range = { client: "Northstar", from: await p.inputValue("#m-from"), to: await p.inputValue("#m-to") };
  const files = (await api("POST", "/v1/documents", { ...range, make: ["invoice"], preview: "files" })).body.files;
  const pdfText = execFileSync("pdftotext", ["-layout", "-", "-"], { input: Buffer.from(files[0].data, "base64") }).toString().replace(/\s+/g, " ");
  for (const v of [amount, total, "Fixed fee"]) assert.ok(pdfText.includes(v), `${v} is on the PDF`);
  assert.ok(!/\bHOURS\b/.test(pdfText), "no work table on the PDF");
  assert.deepEqual(p.errors, []);
  await p.close();
});
