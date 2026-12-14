// The app at workstub.dev/app (Professional), driven in a real browser on a signed-in account
// with this computer's work synced: change recorded work, add work by hand, choose what goes on
// an invoice and download it, change your business details.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { accountApi, closeBrowser, page as newPage, sessionOf, signIn, startPlan, startServer, user } from "./harness.mjs";

let u, server, url;

const day = (d) => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), d, 10); };

before(async () => {
  server = await startServer();
  u = user(server);
  const folder = u.work("alder");
  u.record({ id: "alpha", cwd: folder, start: day(1), minutes: 50, files: ["src/cart.ts"] });
  u.record({ id: "beta", cwd: folder, start: day(2), minutes: 95, files: ["src/api.ts"] });
  assert.equal(u.ws("assign", "claude-code-alpha", "Alderbrook").code, 0);
  u.record({ id: "gamma", cwd: u.work("elsewhere"), start: day(3), minutes: 30, files: ["notes.md"] });
  await signIn(server, u, "maya@example.com");
  const api = accountApi(server, u);
  assert.equal((await api("PATCH", "/v1/settings", { name: "Maya Lindqvist" })).status, 200);
  assert.equal((await api("PUT", "/v1/clients/Alderbrook", { rate: 100 })).status, 200);
  await startPlan(server, u);
  assert.equal(u.ws("sync").code, 0);
  url = server.url + "/app";
});
after(async () => { server.stop(); await closeBrowser(); });

// A page signed in to the account, as the account page leaves it.
async function page(opts) {
  const p = await newPage(opts);
  await p.goto(server.url + "/account");
  await p.evaluate((s) => localStorage.setItem("ws-session", s), sessionOf(u));
  return p;
}

const saved = (p, method) => p.waitForResponse((r) => r.url().includes("/v1/") && r.request().method() === method);

test("work: change a description and billed hours, they stay after reload; add work by hand", async () => {
  const p = await page();
  await p.goto(url);
  const first = p.locator("#w-rows tr").first();
  await first.waitFor();
  assert.equal(await p.locator("#w-rows tr").count(), 2);
  assert.equal(await first.locator("td").nth(3).textContent(), "0:50");

  let r = saved(p, "PATCH");
  await first.getByLabel(/^Description/).fill("Fixed the cart total");
  await first.getByLabel(/^Description/).press("Tab");
  await r;
  r = saved(p, "PATCH");
  await p.locator("#w-rows tr").first().getByLabel(/^Billed hours/).fill("1.25");
  await p.locator("#w-rows tr").first().getByLabel(/^Billed hours/).press("Tab");
  await r;

  await p.reload();
  const row = p.locator("#w-rows tr").first();
  await row.waitFor();
  assert.equal(await row.getByLabel(/^Description/).inputValue(), "Fixed the cart total");
  assert.equal(await row.getByLabel(/^Billed hours/).inputValue(), "1.25");
  assert.equal(await row.locator(".edited").count(), 2, "both changes are marked");
  assert.equal(await row.getByRole("button", { name: /^Delete/ }).count(), 0, "recorded work can't be deleted");

  // Back to the recorded hours, then add an hour by hand.
  r = saved(p, "PATCH");
  await row.getByRole("button", { name: "Back to recorded hours" }).click();
  await r;
  assert.equal(await p.locator("#w-rows tr").first().getByLabel(/^Billed hours/).inputValue(), "0.75");
  await p.selectOption("#a-client", "Alderbrook");
  await p.fill("#a-hours", "0.5");
  await p.fill("#a-desc", "Call about the launch");
  await p.getByRole("button", { name: "Add", exact: true }).click();
  await p.waitForSelector("#w-rows :text('added by hand')");
  assert.equal(await p.locator("#w-rows tr").count(), 3);
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("the top shows today and this cycle per client, follows changes, and leads to making documents", async () => {
  const p = await page();
  await p.goto(url);
  const strip = p.locator("#earn .c", { hasText: "Alderbrook" });
  await strip.waitFor();
  assert.match(await strip.textContent(), /billable/);
  assert.match(await strip.textContent(), /unbilled \(.*\d/);
  const before = await strip.textContent();
  await p.locator("#w-rows tr").first().waitFor();
  const r = saved(p, "PATCH");
  await p.locator("#w-rows tr").first().getByLabel(/^Billable/).uncheck();
  await r;
  await p.waitForFunction((b) => document.querySelector("#earn .c")?.textContent !== b, before);
  await p.locator("#w-rows tr").first().getByLabel(/^Billable/).check();
  await strip.getByRole("link", { name: "Make documents" }).click();
  await p.waitForFunction(() => !document.querySelector("#make").hidden && document.querySelector("#m-client").value === "Alderbrook");
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("make: leave an entry out, totals follow; the invoice downloads", async () => {
  const p = await page({ width: 390 });
  await p.goto(url);
  await p.click("#tab-make");
  await p.waitForSelector("#m-totals tr");
  const total = () => p.locator("#m-totals tr").last().locator("td").last().textContent();
  const before = await total();
  const r = saved(p, "POST");
  await p.locator("#m-rows input[type=checkbox]").first().uncheck();
  await r;
  await p.waitForFunction((b) => document.querySelector("#m-totals tr:last-child td:last-child").textContent !== b, before);
  assert.notEqual(await total(), before);

  await p.getByRole("checkbox", { name: "Timesheet" }).uncheck();
  await p.getByRole("checkbox", { name: "Work report" }).uncheck();
  const download = p.waitForEvent("download");
  await p.getByRole("button", { name: "Make" }).click();
  const file = await download;
  assert.match(file.suggestedFilename(), /\.pdf$/);
  await p.waitForSelector("#d-rows tr:has-text('Alderbrook')");
  assert.match(await p.textContent("#d-rows tr"), /invoice-.*\.pdf/, "what was made is listed");
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("settings: change the business name", async () => {
  const p = await page();
  await p.goto(url);
  await p.click("#tab-settings");
  await p.waitForFunction(() => document.querySelector("#s-name").value === "Maya Lindqvist");
  await p.fill("#s-name", "Lindqvist Studio");
  assert.equal(await p.getByRole("checkbox", { name: "Keep each session's chat" }).isChecked(), false, "off by default");
  await p.getByRole("checkbox", { name: "Keep each session's chat" }).check();
  await p.getByRole("button", { name: "Save" }).first().click();
  await p.waitForSelector("#s-biz .status:has-text('Saved')");
  await p.reload();
  await p.waitForFunction(() => document.querySelector("#s-name").value === "Lindqvist Studio");
  assert.equal(await p.getByRole("checkbox", { name: "Keep each session's chat" }).isChecked(), true);
  assert.equal(u.ws("sync").code, 0);
  const here = JSON.parse(readFileSync(join(u.env.WORKSTUB_HOME, "profile.json"), "utf8"));
  assert.deepEqual([here.from, here.keepChats], ["Lindqvist Studio", true], "the computer takes the settings on sync");
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("who is this for: unassigned work comes first; a new client is named there; any entry's client can change", async () => {
  const p = await page();
  await p.goto(url);
  const ask = p.locator("#w-ask-rows tr");
  await ask.first().waitFor();
  assert.equal(await ask.count(), 1, "only the session from a folder with no choice yet");
  assert.equal(await p.locator("#w-rows tr").count(), 3, "beta followed alpha automatically");
  assert.equal(await p.locator("#w-rows .tag:text-is('auto')").count(), 1);

  await ask.first().getByLabel(/^Who is this for/).selectOption({ label: "New client…" });
  await ask.first().getByLabel(/^New client,/).fill("Birchwood");
  let r = saved(p, "PATCH");
  await ask.first().getByRole("button", { name: "Add", exact: true }).click();
  await r;
  await p.waitForFunction(() => document.querySelector("#w-ask").hidden);
  assert.equal(await p.locator("#w-rows tr").count(), 4);
  assert.ok((await p.locator("#a-client option").allTextContents()).includes("Birchwood"), "the new client is everywhere");

  // Its entry's client can change again: not client work.
  const row = p.locator("#w-rows tr", { has: p.locator("option:checked", { hasText: "Birchwood" }) });
  r = saved(p, "PATCH");
  await row.getByLabel(/^Client,/).selectOption({ label: "Not client work" });
  await r;
  await p.waitForFunction(() => [...document.querySelectorAll("#w-rows select")].some((s) => s.selectedOptions[0]?.textContent === "Not client work"));
  assert.equal(u.ws("sync").code, 0);
  assert.equal(JSON.parse(u.ws("status", "--json").out).recording.unassigned, 0, "the choice came back to the computer");
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("settings on a phone: a client's delivery is one setting; the client's email is for the invoice only", async () => {
  const p = await page({ width: 390 });
  await p.goto(url + "#settings");
  await p.locator("#s-clients summary", { hasText: "Alderbrook" }).click();
  const form = p.locator("#s-clients details[open] form");
  await form.getByLabel("Email (on the invoice)").waitFor();
  assert.equal(await p.getByText(/copy to the client|\bCc\b/).count(), 0, "nothing is sent to clients");
  assert.equal(await form.locator("select").count(), 2, "language and billing cycle, nothing per document");
  await form.getByLabel("Billing cycle").selectOption("week");
  await form.getByLabel("Send days early").fill("2");
  assert.equal(await form.getByLabel("Different taxes for this client").isChecked(), false);
  await form.getByText("Otherwise your default taxes apply.").waitFor();
  await form.getByRole("button", { name: "Save" }).click();
  await form.locator(".status:has-text('Saved')").waitFor();
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, "fits 390 px");
  await p.reload();
  await p.locator("#s-clients summary", { hasText: "Alderbrook" }).click();
  const again = p.locator("#s-clients details[open] form");
  assert.equal(await again.getByLabel("Billing cycle").inputValue(), "week");
  assert.equal(await again.getByLabel("Send days early").inputValue(), "2");
  await again.getByLabel("Billing cycle").selectOption("month");
  await again.getByLabel("Send days early").fill("0");
  await again.getByRole("button", { name: "Save" }).click();
  await again.locator(".status:has-text('Saved')").waitFor();
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("numbers: this cycle per client and the dates' work, drawn and as tables, by client", async () => {
  const p = await page({ width: 390 });
  await p.goto(url + "#numbers");
  const card = p.locator("#n-cycle .card", { hasText: "Alderbrook" });
  await card.waitFor();
  assert.match(await card.textContent(), /h\b/);
  assert.match(await card.textContent(), /\$/, "earnings so far, at the client's rate");
  assert.match(await card.textContent(), /By the end/i, "a projection to the cycle's end");
  const charts = p.locator("#numbers svg[role=img]");
  assert.ok(await charts.count() >= 4, "per-day, per-month, by client and weekday charts");
  for (const svg of await charts.all()) assert.ok((await svg.getAttribute("aria-label")).length > 10);
  assert.ok(await p.locator("#numbers svg rect title, #numbers svg path title").count() > 0, "every mark tells its value on hover");
  assert.ok(await p.locator("#numbers details table").count() >= 4, "each chart can be read as a table");
  await p.selectOption("#n-client", "Alderbrook");
  await p.waitForFunction(() => !document.querySelector("#n-clients")?.textContent.includes("Birchwood"));
  await p.fill("#n-from", "2020-01-01");
  await p.locator("#n-from").dispatchEvent("change");
  await p.waitForSelector("#n-err:has-text('400')");
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, "fits 390 px");
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("the email's link opens that client's dates in Work, with a way to resend the documents", async () => {
  const d = (n) => { const x = day(n); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; };
  const p = await page();
  await p.goto(`${url}?client=Alderbrook&from=${d(1)}&to=${d(2)}#work`);
  await p.locator("#w-rows tr").first().waitFor();
  assert.deepEqual([await p.inputValue("#w-client"), await p.inputValue("#w-from"), await p.inputValue("#w-to")], ["Alderbrook", d(1), d(2)]);
  p.once("dialog", (x) => x.accept());
  await p.locator("#w-resend").getByRole("button", { name: /^Resend documents/ }).click();
  await p.waitForSelector("#w-resend :text('Emailed to')");
  assert.deepEqual(p.errors, []);
  await p.close();
});
