// A fixed-fee client in the app: the Overview's unbilled amount is the fee accrued to the day the
// account says it is (no "Set rate"), and the invoice's preview is its PDF, drawn page by page:
// the fee line (words, share, monthly fee, amount), the work in hours with no amounts, the total.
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
  assert.equal((await api("PUT", "/v1/clients/Radium", { feePerYear: 400000, taxes: [{ name: "HST", rate: 13 }], invoiceDescription: "Consulting services: backend and ML infrastructure engineering" })).status, 200);
  await startPlan(server, u);
  assert.equal(u.ws("sync").code, 0);
  url = server.url + "/app";
});
after(async () => { server.stop(); await closeBrowser(); });

// The preview's answer (POST /v1/documents, preview: "files"), the invoice's text, its pages drawn.
const previewed = (p) => p.waitForResponse((r) => r.url().endsWith("/v1/documents") && r.request().method() === "POST" && JSON.parse(r.request().postData() || "{}").preview === "files").then((r) => r.json());
const textOf = (file) => execFileSync("pdftotext", ["-layout", "-", "-"], { input: Buffer.from(file.data, "base64") }).toString().replace(/\s+/g, " ");
const pagesOf = (file) => Number(/Pages:\s+(\d+)/.exec(execFileSync("pdfinfo", ["-"], { input: Buffer.from(file.data, "base64") }).toString())[1]);
const drawn = (p, file) => p.waitForFunction((k) => { const b = document.querySelector("#m-pages"); return !b.hidden && b.querySelectorAll("canvas").length === k; }, pagesOf(file));

async function page(opts) {
  const p = await newPage(opts);
  await p.goto(server.url + "/account");
  await p.evaluate((s) => { localStorage.setItem("ws-session", s); localStorage.setItem("ws-consent", "no"); }, sessionOf(u));
  return p;
}

for (const width of [390, 1280]) test(`${width} px: the Overview shows the fee accrued to today as unbilled; the preview's fee lines are the PDF's, no work`, async () => {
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

  // The invoice for the cycle (the whole month): its preview is its PDF.
  const shown = previewed(p);
  await row.getByRole("link", { name: "Create Radium's invoice" }).click();
  const file = (await shown).files[0];
  await drawn(p, file);
  const pdfText = textOf(file);
  for (const v of ["Consulting services: backend and ML infrastructure", "SHARE MONTHLY FEE (CAD) AMOUNT (CAD)", "$33,333.33 $33,333.33", "HST (13%) $4,333.33", "Total due (CAD) $37,666.66"]) assert.ok(pdfText.includes(v), `${v} is on the preview\n${pdfText}`);
  assert.match(pdfText, /(\d+)\/\1 \$33,333\.33/, "the whole month");
  assert.ok(!/RATE|\bWORK\b|\bHOURS\b/.test(pdfText), "the fee only: the work is the timesheet's");
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, "no sideways scroll");
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("390 px: a fixed-fee client with no work: ready to bill; its invoice is the fee and the totals, no Work section, the PDF's", async () => {
  const p = await page({ width: 390 });
  await p.goto(url + "#overview");
  const row = p.locator("#ready li.rb", { hasText: "Northstar" });
  await row.waitFor();
  assert.match(await row.textContent(), /0\.00 h unbilled/);
  const shown = previewed(p);
  await row.getByRole("link", { name: "Create Northstar's invoice" }).click();
  const file = (await shown).files[0];
  await drawn(p, file);
  await idle(p);
  assert.equal(await p.isVisible("#m-none"), true, "no work in these dates, said");
  const pdfText = textOf(file);
  for (const v of ["Professional services", "$10,000.00", "Total due (CAD) $11,300.00"]) assert.ok(pdfText.includes(v), `${v} is on the preview\n${pdfText}`);
  assert.ok(!/\bHOURS\b|\bWORK\b/.test(pdfText), "no work table, no Work heading");
  assert.deepEqual(p.errors, []);
  await p.close();
});
