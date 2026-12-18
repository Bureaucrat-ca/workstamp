// Every page of the site and every screen of the app on a phone (360 and 390 px), as a phone user
// meets it: nothing scrolls sideways or is cut off, standalone buttons and links are big enough to
// tap, no field makes iOS zoom, stacked docs tables read as name -> description, dialogs fit and
// nothing hides under the tab bar (tests/blackbox/mobile.mjs says how each is measured).
import assert from "node:assert/strict";
import { readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { accountApi, closeBrowser, idle, page as newPage, signIn, siteSessionOf, startPlan, startServer, user } from "./harness.mjs";
import { mobileProblems } from "./mobile.mjs";

let server, pro, free, invoice;
const day = (d) => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), d, 10); };
const isoDay = (d) => { const x = day(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; };
const CLIENT = "Alderbrook Market Cooperative";

before(async () => {
  server = await startServer();
  // Professional, with what runs long on a phone: a long client name, email and link, an invoice,
  // a kept chat, payment methods, an API key; work not yet invoiced for the preview.
  pro = user(server);
  const folder = pro.work("alder");
  pro.record({ id: "alpha", cwd: folder, start: day(1), minutes: 50, files: ["src/cart.ts"] });
  pro.record({ id: "beta", cwd: folder, start: day(2), minutes: 95, files: ["src/api.ts"] });
  const chat = join(pro.dir, "chat.jsonl");
  writeFileSync(chat, JSON.stringify({ type: "user", message: "hello" }) + "\n");
  for (const hook_event_name of ["SessionStart", "UserPromptSubmit", "SessionEnd"]) pro.hook("claude-code", { session_id: "0730e771-4c1a-4b5e-9d1f-2a7e5c3b9f10", cwd: folder, transcript_path: chat, hook_event_name, source: "startup", reason: "exit", prompt: "x" });
  assert.equal(pro.ws("assign", "claude-code-alpha", CLIENT).code, 0);
  assert.equal(pro.ws("assign", "--folder", CLIENT, "--cwd", folder).code, 0);
  await signIn(server, pro, "maya.lindqvist.consulting@alderbrook-market-example.com");
  const api = accountApi(server, pro);
  assert.equal((await api("PUT", `/v1/clients/${encodeURIComponent(CLIENT)}`, { rate: 100, email: "accounts-payable.department@alderbrook-market-example.com" })).status, 200);
  assert.equal((await api("PUT", "/v1/clients/Northwind", { rate: 85 })).status, 200);
  // A fixed-fee client with unpaid time: its form's hours a week and rows of date, hours and note.
  assert.equal((await api("PUT", "/v1/clients/Boreal", { feePerYear: 400000, hoursPerWeek: 37.5, unpaid: [{ date: isoDay(1), hours: 4, note: "Dentist, then the school pickup" }, { date: isoDay(2), hours: 8 }] })).status, 200);
  await startPlan(server, pro);
  assert.equal((await api("PATCH", "/v1/settings", { keepChats: true, name: "Maya Lindqvist" })).status, 200);
  assert.equal(pro.ws("sync").code, 0);
  assert.equal((await api("POST", "/v1/entries", { client: CLIENT, date: isoDay(3), hours: 1, description: "Planning call, https://alderbrook-market-example.com/holiday-sale-landing-page" })).status, 200);
  const made = await api("POST", "/v1/documents", { client: CLIENT, from: isoDay(1), to: isoDay(28), send: "me" });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  invoice = Buffer.from(made.body.files.find((f) => /^invoice.*\.pdf$/.test(f.name)).data, "base64");
  for (const [d, hours, description] of [[4, 2.5, "Checkout flow review"], [5, 1.25, "Inventory sync job"]]) assert.equal((await api("POST", "/v1/entries", { client: "Northwind", date: isoDay(d), hours, description })).status, 200);
  const site = await siteSessionOf(server, pro);
  const eft = await server.api("POST", "/v1/payment", { type: "eft", institution: "999", transit: "12345", account: "1234567053", holder: "Jordan Sample" }, site);
  assert.equal(eft.status, 200, JSON.stringify(eft.body));
  assert.equal((await server.api("POST", "/v1/payment", { type: "link", url: "https://pay.example.com/c/a-long-payment-link-for-alderbrook-market-cooperative", label: "Card" }, site)).status, 200);
  assert.equal((await api("PUT", `/v1/clients/${encodeURIComponent(CLIENT)}`, { paymentMethods: [eft.body.id] })).status, 200);
  assert.equal((await server.api("POST", "/api/apikeys", { name: "Nightly invoice script" }, site)).status, 200);
  free = user(server);
  await signIn(server, free, "alex@example.com");
});
after(async () => { server.stop(); await closeBrowser(); });

async function page(u, width) {
  const p = await newPage({ width, height: 780 });
  await p.goto(server.url + "/contact");
  await p.evaluate(() => localStorage.setItem("ws-consent", "no"));
  if (u) await p.evaluate((s) => localStorage.setItem("ws-session", s), await siteSessionOf(server, u));
  return p;
}

const SITE = ["/", "/docs", ...readdirSync(new URL("../../site/docs/", import.meta.url)).filter((f) => f.endsWith(".html")).map((f) => "/docs/" + f.slice(0, -5)), "/verify", "/privacy", "/terms", "/contact", "/account"];
// [what, how to get there]: each ends on the screen, finished.
const go = (path, ready, state = "visible") => async (p) => { await p.goto(server.url + path); await p.locator(ready).first().waitFor({ state }); };
const APP = [
  ["overview", go("/app#overview", ".rbs li")], ["analytics", go("/app#overview/analytics", "#n-body svg.chart")], ["analytics, time", go("/app#overview/analytics/time", "#n-body svg.chart")], ["analytics, clients", go("/app#overview/analytics/clients", "#n-cycle article")],
  ["work", go("/app#work/list", "#w-rows tr")], ["an entry", async (p) => { await go("/app#work/list", "#w-rows a.view")(p); await p.locator("#w-rows a.view").first().click(); await p.waitForSelector("[data-view=entry]:not([hidden])"); }],
  ["documents", go("/app#documents", "#d-rows tr")],
  ["create documents, its preview", async (p) => { await go("/app#make", "#m-client option[value=Northwind]", "attached")(p); await p.selectOption("#m-client", "Northwind"); await p.locator("#m-pages canvas").first().waitFor(); }],
  ["clients", go("/app#clients", "#c-rows tr")], ["a client", go(`/app#clients/${encodeURIComponent(CLIENT)}`, "#cl-form [name=paymentMethods]:checked")],
  ["a fixed-fee client, its unpaid time", go("/app#clients/Boreal", "#cl-form [data-rows=unpaid] .row")],
  ["settings", go("/app#settings", "[data-view=settings][data-at=index]")], ["business and payment", go("/app#settings/business", "#pay-list li")],
  ["a payment method's form", async (p) => { await go("/app#settings/business", "#pay-list li")(p); await p.click("#pay-add"); await p.waitForSelector("#pay-form:not([hidden])"); }],
  ["account", go("/app#settings/account", "#plan-title:not(:empty)")], ["connections", go("/app#settings/connections", "#key-list li")],
  ["data", go("/app#settings/data", "#chat-list tr")], ["deleting the account", async (p) => { await go("/app#settings/data", "#chat-list tr")(p); await p.click("#del"); await p.waitForSelector("#del-form:not([hidden])"); }],
  ["preferences", go("/app#settings/preferences", "#s-hide")],
  ["report a problem", async (p) => { await go("/app#overview", ".rbs li")(p); await p.click(".usermenu summary"); await p.click(".usermenu [data-report]"); await p.waitForSelector("dialog.report[open]"); }],
];

for (const width of [360, 390]) {
  test(`at ${width}px every site page fits a phone`, async () => {
    const p = await page(null, width);
    const found = [];
    const check = async (what) => { await idle(p); for (const x of await mobileProblems(p)) found.push(`${what}: ${x}`); };
    for (const path of SITE) { assert.equal((await p.goto(server.url + path)).status(), 200, path); await check(path); }
    await p.goto(server.url + "/account");
    await p.fill("#email", "phone@example.com");
    await p.getByRole("button", { name: "Send code" }).click();
    await p.waitForSelector("#code:visible");
    await check("sign-in, the code");
    await p.goto(server.url + "/verify");
    await p.setInputFiles("#file", { name: "invoice.pdf", mimeType: "application/pdf", buffer: invoice });
    await p.waitForSelector("#lines tr");
    await check("verify, a checked invoice");
    assert.deepEqual(found, []);
    assert.deepEqual(p.errors, []);
    await p.close();
  });

  test(`at ${width}px every app screen fits a phone`, async () => {
    const found = [];
    let p = await page(pro, width);
    for (const [what, open] of APP) { await open(p); await idle(p); for (const x of await mobileProblems(p)) found.push(`${what}: ${x}`); }
    assert.deepEqual(p.errors, []);
    await p.close();
    p = await page(free, width);
    for (const [what, path] of [["a free account's home", "/app#home"], ["a free account's settings", "/app#settings"]]) {
      await p.goto(server.url + path);
      await p.waitForSelector("[data-view]:not([hidden])"); await idle(p);
      for (const x of await mobileProblems(p)) found.push(`${what}: ${x}`);
    }
    assert.deepEqual(found, []);
    assert.deepEqual(p.errors, []);
    await p.close();
  });
}

// The guard itself, on the table that started this: what's recorded and what's never recorded as
// two columns read, once stacked, as one list of things recorded.
test("a stacked table that isn't name -> description pairs is caught", async () => {
  const p = await newPage({ width: 360 });
  await p.goto(server.url + "/contact");
  await p.evaluate(() => { document.querySelector("main").innerHTML = `<table class="stack"><tr><th>Recorded</th><th>Never recorded</th></tr><tr><td>Which tool ran</td><td>Prompts and replies</td></tr><tr><td>Where the agent keeps its transcript (the path only)</td><td></td></tr></table>`; });
  assert.deepEqual(await mobileProblems(p), ['stacked table row with an empty cell: tr "Where the agent keeps its transcript (th"']);
  await p.close();
});
