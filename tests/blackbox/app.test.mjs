// The app at workstub.dev/app (Professional), driven in a real browser on a signed-in account
// with this computer's work synced: change recorded work on its own screen, add work by hand,
// choose what goes on an invoice and download it, change your business details.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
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
  assert.equal(u.ws("assign", "--folder", "Alderbrook", "--cwd", folder).code, 0); // beta follows its folder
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
  await p.evaluate((s) => { localStorage.setItem("ws-session", s); localStorage.setItem("ws-consent", "no"); }, sessionOf(u));
  return p;
}

const saved = (p, method) => p.waitForResponse((r) => r.url().includes("/v1/") && r.request().method() === method);
const workShown = (p) => p.waitForFunction(() => location.hash === "#work" && !document.querySelector("[data-view=work]").hidden);

test("work: change a description and billed hours on the entry's screen, they stay after reload; add work by hand", async () => {
  const p = await page();
  await p.goto(url + "#work");
  const first = p.locator("#w-rows tr").last(); // the older entry: newest come first
  await first.waitFor();
  assert.equal(await p.locator("#w-rows tr").count(), 2);
  const dates = await p.locator("#w-rows td.c-date").evaluateAll((tds) => tds.map((td) => td.title));
  assert.deepEqual(dates, [...dates].sort().reverse(), "newest first");
  assert.equal(await first.locator("td.c-rec").textContent(), "0.83 h");

  await first.getByRole("link", { name: /^View/ }).click();
  await p.waitForFunction(() => !document.querySelector("[data-view=entry]").hidden && document.querySelector("#e-hours").value);
  await p.fill("#e-desc", "Fixed the cart total");
  await p.fill("#e-hours", "1.25");
  const r = saved(p, "PATCH");
  await p.click("#e-save");
  await r;
  await workShown(p);

  await p.reload();
  const row = p.locator("#w-rows tr").last();
  await row.waitFor();
  assert.equal(await row.locator(".desc").textContent(), "Fixed the cart total");
  assert.equal(await row.locator("td.c-billed").textContent(), "1.25 h");
  assert.equal(await row.locator(".c-src").textContent(), "Edited", "the change is marked");
  await row.getByRole("link", { name: /^View/ }).click();
  await p.locator("#e-hours-reset").waitFor();
  assert.equal(await p.isVisible("#e-delete"), false, "recorded work can't be deleted");

  // Back to the recorded hours, then add half an hour by hand.
  const back = saved(p, "PATCH");
  await p.getByRole("button", { name: "Back to recorded hours" }).click();
  await back;
  await p.waitForFunction(() => document.querySelector("#e-hours").value === "0.75");
  await p.goto(url + "#work");
  await p.click("#w-add-open");
  await p.selectOption("#a-client", "Alderbrook");
  await p.fill("#a-hours", "0.5");
  await p.fill("#a-desc", "Call about the launch");
  await p.locator("#w-add").getByRole("button", { name: "Add", exact: true }).click();
  await p.waitForSelector("#w-rows :text('Added by hand')");
  assert.equal(await p.locator("#w-rows tr").count(), 3);
  assert.deepEqual(p.errors, []);
  await p.close();
});

// Billable on or off for the first entry in Work, on its screen.
async function billable(p, on) {
  await p.goto(url + "#work");
  await p.locator("#w-rows tr").first().getByRole("link", { name: /^View/ }).click();
  await p.waitForFunction(() => !document.querySelector("[data-view=entry]").hidden && document.querySelector("#e-hours").value);
  await p.setChecked("#e-billable", on);
  const r = saved(p, "PATCH");
  await p.click("#e-save");
  await r;
  await workShown(p);
}

test("the overview shows each client's cycle, follows changes, and leads to making documents", async () => {
  const p = await page();
  await p.goto(url);
  const row = p.locator("#ready li", { hasText: "Alderbrook" });
  await row.waitFor();
  assert.match(await row.textContent(), /\d h/);
  assert.match(await row.textContent(), /\$/, "unbilled, at the client's rate");
  const before = await row.textContent();
  await billable(p, false);
  await p.goto(url + "#overview");
  await p.waitForFunction((b) => { const r = [...document.querySelectorAll("#ready li")].find((t) => t.textContent.includes("Alderbrook")); return r && r.textContent !== b; }, before);
  await billable(p, true);
  await p.goto(url + "#overview");
  await row.getByRole("link", { name: "Create Alderbrook's invoice" }).click();
  await p.waitForFunction(() => !document.querySelector("[data-view=make]").hidden && document.querySelector("#m-client").value === "Alderbrook");
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("make: leave an entry out, the total follows; the invoice downloads", async () => {
  const p = await page({ width: 390 });
  await p.goto(url + "#make");
  await p.waitForSelector("#m-totals tr");
  await p.waitForFunction(() => document.querySelector("#m-total").textContent);
  const total = () => p.textContent("#m-total");
  const before = await total();
  const r = saved(p, "POST");
  await p.locator("#m-rows input[type=checkbox]").first().uncheck();
  await r;
  await p.waitForFunction((b) => document.querySelector("#m-total").textContent !== b, before);
  assert.notEqual(await total(), before);

  await p.getByRole("checkbox", { name: "Timesheet" }).uncheck();
  await p.getByRole("checkbox", { name: "Work report" }).uncheck();
  const download = p.waitForEvent("download");
  await p.getByRole("button", { name: "Make", exact: true }).click();
  const file = await download;
  assert.match(file.suggestedFilename(), /\.pdf$/);
  await p.waitForSelector("#m-status:has-text('invoice-')");
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("make: the preview is the invoice: business and client details, dated lines with rate and amount, taxes, the PDF's total; it reads on a phone and the PDF is one tap away", async () => {
  const api = accountApi(server, u);
  const p = await page({ width: 320 });
  await p.goto(url + "#overview");
  await p.waitForSelector("#ready li");
  // Set while the app is open (by the agent, or another tab): the preview still shows it.
  assert.equal((await api("PATCH", "/v1/settings", { name: "Lindqvist Consulting", address: "12 Rue Principale\nGatineau QC J8X 1A1", taxIds: [{ name: "GST/HST", number: "123456789RT0001" }], paymentTermsDays: 30 })).status, 200);
  assert.equal((await api("PUT", "/v1/clients/Alderbrook", { address: "400 Bank Street\nOttawa ON K2P 1X9", taxes: [{ name: "HST", rate: 13 }] })).status, 200);
  await p.goto(url + "#make");
  const paper = p.locator("#m-paper");
  await p.waitForFunction(() => document.querySelectorAll("#m-lines .line").length >= 2);
  const text = await paper.innerText();
  assert.match(text, /Lindqvist Consulting/);
  assert.match(text, /12 Rue Principale/);
  assert.match(text, /GST\/HST 123456789RT0001/);
  assert.match(text, /PREVIEW/);
  assert.doesNotMatch(text, /maya@example\.com/);
  assert.match(text, /Alderbrook/);
  assert.match(text, /400 Bank Street/);
  assert.match(text, /30 days/);
  assert.match(text, /HST 13%/);

  // The PDF for the same range: every line's date, rate and amount, and the total, are the preview's.
  const range = { client: "Alderbrook", from: await p.inputValue("#m-from"), to: await p.inputValue("#m-to") };
  const files = (await api("POST", "/v1/documents", { ...range, make: ["invoice"], preview: "files" })).body.files;
  const pdfText = execFileSync("pdftotext", ["-layout", "-", "-"], { input: Buffer.from(files[0].data, "base64") }).toString().replace(/\s+/g, " ");
  const lines = await p.$$eval("#m-lines .line", (ls) => ls.map((l) => Object.fromEntries(["date", "hours", "rate", "amount"].map((k) => [k, l.querySelector(`.l-${k}`).textContent.trim()]))));
  for (const l of lines) {
    assert.ok(l.date && l.rate === "$100.00" && /^\$\d/.test(l.amount), JSON.stringify(l));
    for (const v of Object.values(l)) assert.ok(pdfText.includes(v), `${v} is on the PDF`);
  }
  const total = (await p.textContent("#m-total .v")).trim();
  assert.match(total, /^\$\d/);
  assert.ok(pdfText.includes(total), `the PDF's total is ${total}`);

  // On a phone: no sideways scroll; each line's date and amount share a row, its description under it.
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  const first = p.locator("#m-lines .line").first();
  const [d, a, w] = await Promise.all([".l-date", ".l-amount", ".l-text"].map((s) => first.locator(s).boundingBox()));
  assert.ok(Math.abs(d.y - a.y) < 4 && w.y > d.y + d.height - 2, "date and amount on one row, the work under them");

  const download = p.waitForEvent("download");
  await p.getByRole("button", { name: "PDF" }).click();
  assert.match((await download).suggestedFilename(), /^invoice-preview-.*\.pdf$/);
  // Back as the other tests expect it.
  assert.equal((await api("PATCH", "/v1/settings", { name: "Maya Lindqvist", address: null, taxIds: null, paymentTermsDays: null })).status, 200);
  assert.equal((await api("PUT", "/v1/clients/Alderbrook", { address: null, taxes: null })).status, 200);
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("settings: change the business name; keep each session's chat", async () => {
  const p = await page();
  await p.goto(url + "#settings/business");
  await p.waitForFunction(() => document.querySelector("#s-name").value === "Maya Lindqvist");
  await p.fill("#s-name", "Lindqvist Studio");
  await p.locator("#s-biz").getByRole("button", { name: "Save" }).click();
  await p.waitForSelector("#s-biz .status:has-text('Saved')");
  await p.goto(url + "#settings/data");
  const keep = p.getByRole("checkbox", { name: "Keep each session's chat" });
  await keep.waitFor();
  assert.equal(await keep.isChecked(), false, "off by default");
  await keep.check();
  await p.locator("#s-keep").getByRole("button", { name: "Save" }).click();
  await p.waitForSelector("#s-keep .status:has-text('Saved')");
  await p.reload();
  await p.waitForFunction(() => document.querySelector("#s-keepchats").checked);
  await p.goto(url + "#settings/business");
  await p.waitForFunction(() => document.querySelector("#s-name").value === "Lindqvist Studio");
  assert.equal(u.ws("sync").code, 0);
  const here = JSON.parse(readFileSync(join(u.env.WORKSTUB_HOME, "profile.json"), "utf8"));
  assert.deepEqual([here.from, here.keepChats], ["Lindqvist Studio", true], "the computer takes the settings on sync");
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("who is this for: unassigned work comes first; a new client is named there; any entry's client can change", async () => {
  const p = await page();
  await p.goto(url + "#work");
  const ask = p.locator("#w-ask-rows tr");
  await ask.first().waitFor();
  assert.equal(await ask.count(), 1, "only the session from a folder with no choice yet");
  assert.equal(await p.locator("#w-rows tr").count(), 3, "beta followed alpha automatically");
  assert.equal(await p.locator("#w-rows .tags .badge:text-is('auto')").count(), 0, "no auto chip: nothing to act on");

  await ask.first().getByLabel(/^Who is this for/).selectOption({ label: "New client…" });
  await ask.first().getByLabel(/^New client,/).fill("Birchwood");
  let r = saved(p, "PATCH");
  await ask.first().getByRole("button", { name: "Add", exact: true }).click();
  await r;
  await p.waitForFunction(() => document.querySelector("#w-ask").hidden);
  assert.equal(await p.locator("#w-rows tr").count(), 4);
  assert.ok((await p.locator("#a-client option").allTextContents()).includes("Birchwood"), "the new client is everywhere");

  // Its entry's client can change again: not client work.
  await p.locator("#w-rows tr", { has: p.locator("small", { hasText: "Birchwood" }) }).getByRole("link", { name: /^View/ }).click();
  await p.waitForFunction(() => document.querySelector("#e-client")?.value === "Birchwood");
  await p.selectOption("#e-client", { label: "Not client work" });
  r = saved(p, "PATCH");
  await p.click("#e-save");
  await r;
  await workShown(p);
  await p.waitForSelector("#w-rows small:text-is('Not client work')");
  assert.equal(u.ws("sync").code, 0);
  assert.equal(JSON.parse(u.ws("status", "--json").out).recording.unassigned, 0, "the choice came back to the computer");
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("a client on a phone: delivery is one setting; the client's email is for the invoice only", async () => {
  const p = await page({ width: 390 });
  await p.goto(url + "#clients/Alderbrook");
  const form = p.locator("#cl-form form");
  await form.getByLabel("Email (on the invoice)").waitFor();
  assert.equal(await p.getByText(/copy to the client|\bCc\b/).count(), 0, "nothing is sent to clients");
  assert.equal(await form.locator("select").count(), 3, "billing (per hour or fixed fee), language and billing cycle, nothing per document");
  await form.getByLabel("Billing cycle").selectOption("week");
  await form.getByLabel("Send days early").fill("2");
  assert.equal(await form.getByLabel("Different taxes for this client").isChecked(), false);
  await form.getByText("Otherwise your default taxes apply.").waitFor();
  await form.getByRole("button", { name: "Save" }).click();
  await form.locator(".status:has-text('Saved')").waitFor();
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, "fits 390 px");
  await p.reload();
  const again = p.locator("#cl-form form");
  await again.getByLabel("Billing cycle").waitFor();
  assert.equal(await again.getByLabel("Billing cycle").inputValue(), "week");
  assert.equal(await again.getByLabel("Send days early").inputValue(), "2");
  await again.getByLabel("Billing cycle").selectOption("month");
  await again.getByLabel("Send days early").fill("0");
  await again.getByRole("button", { name: "Save" }).click();
  await again.locator(".status:has-text('Saved')").waitFor();
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("analytics, from the Overview: Earnings, Time and Clients over one date range and client, drawn and as tables", async () => {
  const p = await page({ width: 390 });
  await p.goto(url + "#overview");
  await p.locator("#ready li").first().waitFor();
  await p.getByRole("link", { name: /^Analytics/ }).click();
  await p.waitForFunction(() => location.hash === "#overview/analytics" && !document.querySelector("[data-view=analytics]").hidden);
  const shown = (view) => p.waitForFunction((v) => document.querySelector("#n-body")?.dataset.nview === v && !document.querySelector("#n-body").hidden && document.querySelector("#analysis").getAttribute("aria-busy") === "false", view);
  // Earnings: what the dates earned, per month and by client.
  await shown("earnings");
  assert.equal(await p.getAttribute("[data-nview=earnings]", "aria-current"), "page");
  await p.waitForSelector("#n-body svg.chart");
  assert.match(await p.textContent("#n-body"), /Earned\$[\d,.]+ CAD/);
  // Time: billable hours, recorded and by hand, per month and weekday.
  await p.click("[data-nview=time]");
  await shown("time");
  await p.waitForFunction(() => document.querySelectorAll("#n-body svg[role=img]").length === 2);
  for (const svg of await p.locator("#n-body svg[role=img]").all()) assert.ok((await svg.getAttribute("aria-label")).length > 10);
  assert.ok(await p.locator("#n-body svg g title").count() > 0, "every mark tells its value on hover");
  assert.equal(await p.locator("#n-body details table").count(), 2, "each chart can be read as a table");
  assert.match(await p.textContent("#n-body"), /Billable[\d.]+ h/);
  // Clients: every client over the dates, and this cycle per client.
  await p.click("[data-nview=clients]");
  await shown("clients");
  const card = p.locator("#n-cycle article", { hasText: "Alderbrook" });
  await card.waitFor();
  assert.match(await card.textContent(), /\d\.\d\d h/);
  assert.match(await card.textContent(), /\$[\d,.]+ CAD/, "earnings so far, at the client's rate");
  assert.equal(await p.locator("#n-body svg").count(), 0, "one view drawn at a time");
  const text = await p.textContent("#analysis");
  assert.doesNotMatch(text, /%|per recorded hour|NaN|Infinity/, "no ratios of recorded time");
  // One filter for the three views.
  await p.selectOption("#n-client", "Alderbrook");
  await p.waitForFunction(() => !document.querySelector("#n-clients")?.textContent.includes("Birchwood"));
  await p.click("[data-nview=earnings]");
  await shown("earnings");
  assert.equal(await p.inputValue("#n-client"), "Alderbrook");
  // Date presets, shared by the three views: the last twelve months first; one sets both dates.
  assert.deepEqual(await p.$$eval("#n-preset option", (os) => os.map((o) => o.textContent)), ["This month", "Last month", "Last 3 months", "This year", "Last 12 months", "Custom"]);
  assert.equal(await p.inputValue("#n-preset"), "12m");
  await p.selectOption("#n-preset", "month");
  const month = await p.evaluate(() => { const d = new Date(), p = (n) => String(n).padStart(2, "0"); return [`${d.getFullYear()}-${p(d.getMonth() + 1)}-01`, `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())}`]; });
  assert.deepEqual([await p.inputValue("#n-from"), await p.inputValue("#n-to")], month);
  await shown("earnings");
  await p.click("[data-nview=time]");
  await shown("time");
  assert.deepEqual([await p.inputValue("#n-preset"), await p.inputValue("#n-client")], ["month", "Alderbrook"], "kept between the views");
  await p.fill("#n-from", "2020-01-01");
  await p.locator("#n-from").dispatchEvent("change");
  await p.waitForSelector("#n-err:has-text('400')");
  assert.equal(await p.inputValue("#n-preset"), "custom", "dates of your own: Custom");
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, "fits 390 px");
  await p.click(".back a");
  await p.waitForFunction(() => location.hash === "#overview" && !document.querySelector("[data-view=overview]").hidden);
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("the email's link opens that client's dates in Work, with a way to resend the documents", async () => {
  const d = (n) => { const x = day(n); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; };
  const p = await page();
  await p.goto(`${url}?client=Alderbrook&from=${d(1)}&to=${d(2)}#work`);
  await p.locator("#w-rows tr").first().waitFor();
  assert.deepEqual([await p.inputValue("#w-client"), await p.inputValue("#w-from"), await p.inputValue("#w-to")], ["Alderbrook", d(1), d(2)]);
  assert.doesNotMatch(await p.textContent("#w-resend"), /changed something/i, "no explanation");
  p.once("dialog", (x) => x.accept());
  await p.locator("#w-resend").getByRole("button", { name: /^Resend documents/ }).click();
  await p.waitForSelector("#w-resend :text('Emailed to')");
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("theme: Auto follows the device, Light and Dark stay after reload; no analytics link in the app", async () => {
  const p = await page({ colorScheme: "dark" });
  await p.goto(url + "#settings/preferences");
  const canvas = () => p.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await p.getByRole("radio", { name: "Auto" }).waitFor();
  assert.ok(await p.getByRole("radio", { name: "Auto" }).isChecked());
  const dark = await canvas();
  await p.getByRole("radio", { name: "Light" }).check();
  const light = await canvas();
  assert.notEqual(light, dark);
  await p.reload();
  await p.getByRole("radio", { name: "Light" }).waitFor();
  assert.ok(await p.getByRole("radio", { name: "Light" }).isChecked());
  assert.equal(await canvas(), light);
  await p.getByRole("radio", { name: "Dark" }).check();
  assert.equal(await canvas(), dark);
  await p.getByRole("radio", { name: "Auto" }).check();
  assert.equal(await canvas(), dark, "back to the device's choice");
  assert.equal(await p.locator("[data-consent]").count(), 0);
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("the account menu shows the business name, not the email, and follows a new name", async () => {
  assert.equal((await accountApi(server, u)("PATCH", "/v1/settings", { name: "Maya Lindqvist" })).status, 200); // other tests rename it
  const p = await page();
  await p.goto(url + "#settings/business");
  await p.locator(".usermenu summary").click();
  const menu = p.locator(".usermenu .more-menu b");
  await p.waitForFunction(() => document.querySelector(".usermenu .more-menu b").textContent === "Maya Lindqvist");
  const name = p.locator("#s-name");
  await name.fill("Lindqvist Studio");
  await Promise.all([saved(p, "PATCH"), name.press("Enter")]);
  await p.waitForFunction(() => document.querySelector(".usermenu .more-menu b").textContent === "Lindqvist Studio");
  assert.doesNotMatch(await menu.textContent(), /@/);
  await name.fill("Maya Lindqvist");
  await Promise.all([saved(p, "PATCH"), name.press("Enter")]);
  assert.deepEqual(p.errors, []);
  await p.close();
});
