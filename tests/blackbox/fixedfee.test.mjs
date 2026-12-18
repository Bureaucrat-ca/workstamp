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
  assert.equal(u.ws("assign", "claude-code-alpha", "Northwind").code, 0);
  await signIn(server, u, "maya@example.com");
  api = accountApi(server, u);
  assert.equal((await api("PATCH", "/v1/settings", { name: "Maya Lindqvist", currency: "CAD" })).status, 200);
  // A second fixed-fee client with no work at all: its fee is still owed.
  assert.equal((await api("PUT", "/v1/clients/Northstar", { feePerYear: 120000, taxes: [{ name: "HST", rate: 13 }] })).status, 200);
  assert.equal((await api("PUT", "/v1/clients/Northwind", { feePerYear: 400000, taxes: [{ name: "HST", rate: 13 }], invoiceDescription: "Consulting services: backend and ML infrastructure engineering" })).status, 200);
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
  assert.ok((await p.textContent("#o-amounts")).includes(both), `the summary's unbilled is ${both}: Northwind's and Northstar's fees, both CAD`);
  const row = p.locator("#ready li.rb", { hasText: "Northwind" });
  assert.ok((await row.textContent()).includes(want), "Northwind's row too");
  assert.equal(await row.locator(".setrate").count(), 0, "a fixed fee is not a missing rate");

  // The invoice for the cycle (the whole month): its preview is its PDF.
  const shown = previewed(p);
  await row.getByRole("link", { name: "Create Northwind's invoice" }).click();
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

// Unpaid time: never work (not on the Overview's hours or in the Work log), taken off the fee
// accrued to today; added to an invoiced month, the invoice is pending until reissued.
test("390 px: unpaid time is no work; the Overview's unbilled is the fee less it; added after the invoice, the invoice is Pending until reissued", async () => {
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const first = iso(day(1)), second = iso(day(2)), last = iso(new Date(day(1).getFullYear(), day(1).getMonth() + 1, 0));
  assert.equal((await api("PUT", "/v1/clients/Boreal", { feePerYear: 400000, unpaid: [{ date: first, hours: 4, note: "Dentist" }] })).status, 200);
  const p = await page({ width: 390 });
  const earned = p.waitForResponse((r) => r.url().includes("/v1/earnings"));
  await p.goto(url + "#overview");
  const { today } = await (await earned).json();
  const row = p.locator("#ready li.rb", { hasText: "Boreal" });
  await row.waitFor();
  const text = await row.textContent();
  assert.ok(text.includes(money(cents(accrued(today) - 769.23))), `the fee to today less 4 h (769.23)\n${text}`);
  assert.match(text, /0\.00 h unbilled/, "no hours: unpaid time isn't work");
  await p.goto(url + "#work/list");
  await p.waitForSelector("#w-rows tr");
  assert.equal(await p.locator("#w-rows tr", { hasText: "Boreal" }).count(), 0, "not in the Work log");
  assert.equal(await p.locator("#w-rows", { hasText: "Dentist" }).count(), 0);

  // The month invoiced; then a full day off on the 2nd: the invoice stays as made, Pending.
  const made = await api("POST", "/v1/documents", { client: "Boreal", from: first, to: last, make: ["invoice"] });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const { id, number, subtotal } = made.body.document;
  assert.equal(subtotal, 32564.1, "33,333.33 − 769.23");
  assert.equal((await api("POST", "/v1/clients/Boreal/unpaid", { date: second, hours: 8 })).body.pending, true);
  await p.goto(url + `#documents/${id}`);
  const doc = p.locator(`#d-rows tr[data-id="${id}"]`);
  await doc.waitFor();
  assert.match(await doc.locator("td.c-num").innerText(), new RegExp(`${number}\\s*Pending`));
  assert.ok((await doc.textContent()).includes(money(32564.1)), "the invoice as made");
  p.on("dialog", (d) => d.accept());
  const download = p.waitForEvent("download");
  await doc.getByRole("button", { name: `Reissue invoice ${number}, Boreal` }).click();
  await download;
  await p.waitForSelector(`#d-status:has-text('Reissued invoice ${number}')`);
  const [top] = (await api("GET", "/v1/documents")).body.documents;
  assert.deepEqual([top.number, top.subtotal, top.pending], [number, 31025.64, undefined], "both deducted, no longer pending");
  const shown = p.locator(`#d-rows tr[data-id="${top.id}"]`);
  assert.doesNotMatch(await shown.locator("td.c-num").innerText(), /Pending/);
  assert.equal(await p.locator("#d-rows td.c-num", { hasText: "Pending" }).count(), 0, "the issue it replaced isn't pending either");
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, "no sideways scroll");
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("1280 px: billed without Workstub: Billed marks the dates, the history lists it, Remove makes them unbilled again", async () => {
  const p = await page({ width: 1280 });
  await p.goto(url + "#make");
  await p.selectOption("#m-client", "Northstar");
  await p.waitForSelector("#m-pages:not([hidden]) canvas");
  const answers = ["INV-7", true];
  p.on("dialog", (d) => { const a = answers.shift(); a === true ? d.accept() : d.accept(a); });
  await p.click("#m-billed");
  const row = p.locator("#d-rows tr", { hasText: "Northstar" });
  await row.waitFor();
  assert.match(await row.textContent(), /Billed · INV-7/);
  assert.ok(!/Not emailed/.test(await row.textContent()));
  await p.goto(url + "#overview");
  await p.waitForSelector("#ready li.rb");
  assert.equal(await p.locator("#ready li.rb", { hasText: "Northstar" }).count(), 0, "its fee is billed: not ready to bill");
  await p.goto(url + "#documents");
  await row.getByRole("button", { name: "Remove billed, Northstar" }).click();
  await p.waitForFunction(() => ![...document.querySelectorAll("#d-rows tr")].some((r) => r.textContent.includes("Northstar")));
  await p.goto(url + "#overview");
  await p.locator("#ready li.rb", { hasText: "Northstar" }).waitFor();
  assert.deepEqual(p.errors, []);
  await p.close();
});
