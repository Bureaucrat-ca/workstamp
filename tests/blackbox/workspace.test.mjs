// The app's shell in a real browser: one route per screen, the old addresses still working, free
// accounts kept out of the Professional workspace but never out of their account's settings,
// and a signed-out visit brought back to where it was going.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { accountApi, closeBrowser, page as newPage, signIn, siteSession, siteSessionOf, startPlan, startServer, user } from "./harness.mjs";

let server, pro, free;
const day = (d) => { const n = new Date(); const x = new Date(n.getFullYear(), n.getMonth(), d, 10); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; };

before(async () => {
  server = await startServer();
  pro = user(server);
  pro.record({ id: "alpha", cwd: pro.work("alder"), start: new Date(`${day(2)}T10:00:00`), minutes: 50, files: ["a.ts"] });
  assert.equal(pro.ws("assign", "claude-code-alpha", "Alderbrook").code, 0);
  await signIn(server, pro, "maya@example.com");
  assert.equal((await accountApi(server, pro)("PUT", "/v1/clients/Alderbrook", { rate: 100 })).status, 200);
  await startPlan(server, pro);
  assert.equal(pro.ws("sync").code, 0);
  free = user(server);
  await signIn(server, free, "alex@example.com");
});
after(async () => { server.stop(); await closeBrowser(); });

async function page(u, opts) {
  const p = await newPage(opts);
  await p.goto(server.url + "/contact");
  await p.evaluate(() => localStorage.setItem("ws-consent", "no")); // the analytics question answered
  if (u) await p.evaluate((s) => localStorage.setItem("ws-session", s), await siteSessionOf(server, u));
  return p;
}
// The screen showing, the nav item marked current, and the address.
const where = (p) => p.evaluate(() => ({ view: document.querySelector("[data-view]:not([hidden])")?.dataset.view, nav: document.querySelector(".side [aria-current=page]")?.dataset.route ?? null, hash: location.hash }));
const at = async (p, path) => { await p.goto(server.url + path); await p.waitForFunction(() => document.querySelector("[data-view]:not([hidden])")); await p.waitForLoadState("networkidle"); return where(p); };

test("Professional: each route has its screen and nav item; Analytics is the Overview's (the old #numbers leads there); #settings leads somewhere", async () => {
  const p = await page(pro);
  for (const [path, view, nav] of [["/app", "overview", "overview"], ["/app#work", "work", "work"], ["/app#documents", "documents", "documents"], ["/app#make", "make", "documents"],
    ["/app#clients", "clients", "clients"], ["/app#clients/Alderbrook", "client", "clients"], ["/app#overview/analytics", "analytics", "overview"], ["/app#numbers", "analytics", "overview"], ["/app#settings", "settings", "settings"]]) {
    const w = await at(p, path);
    assert.deepEqual([w.view, w.nav], [view, nav], path);
  }
  assert.equal((await where(p)).hash, "#settings/business", "Settings names its section");
  // Moving around by the nav, and Back.
  await p.click(".side a[data-route=work]");
  await p.waitForFunction(() => location.hash === "#work" && !document.querySelector("[data-view=work]").hidden);
  await p.goBack();
  await p.waitForFunction(() => !document.querySelector("[data-view=settings]").hidden);
  assert.equal(await p.isVisible(".site-h"), false, "no marketing header inside the app");
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("Connect a computer shows until a computer is connected, with or without a plan", async () => {
  const web = await newPage();
  await web.goto(server.url + "/contact");
  await web.evaluate((s) => { localStorage.setItem("ws-consent", "no"); localStorage.setItem("ws-session", s); }, await siteSession(server, "sam@example.com"));
  await at(web, "/app");
  assert.equal(await web.isVisible("#connect-card"), true, "no computer yet");
  assert.equal(free.ws("sync").code, 0);
  const p = await page(free);
  await at(p, "/app");
  assert.equal(await p.isVisible("[data-view=home] [data-plan=pro]"), true);
  assert.equal(await p.isVisible("#connect-card"), false, "a computer is connected");
});

test("a free account is kept out of the workspace, not out of its settings, and isn't shown a dashboard", async () => {
  const p = await page(free);
  for (const path of ["/app", "/app#overview", "/app#work", "/app#make", "/app#documents", "/app#clients/Alderbrook", "/app#numbers", "/app#overview/analytics", "/app#entry/x"]) {
    const w = await at(p, path);
    assert.equal(w.view, "home", path);
    assert.ok(["", "#home"].includes(w.hash), `${path} -> ${w.hash}`);
  }
  for (const section of ["account", "connections", "data", "preferences"]) assert.equal((await at(p, `/app#settings/${section}`)).hash, `#settings/${section}`);
  assert.equal(await p.isVisible("#s-theme"), true, "the theme is everyone's");
  assert.equal(await p.isVisible("#s-prefs"), false, "hiding amounts is Professional's");
  assert.equal((await at(p, "/app#settings/business")).hash, "#settings/account", "business is Professional's");
  assert.equal(await p.isVisible("[data-set=business]"), false);
  assert.equal(await p.isVisible("#buy [data-plan=pro]"), true, "Professional is offered");
  await at(p, "/app#settings/account");
  await p.waitForSelector("#plan-title:not(:empty)");
  assert.doesNotMatch(await p.evaluate(() => document.querySelector("#shell").innerText), /\bfree\b/i, "no Free label");
  assert.equal(await p.isVisible("#manage"), false);
  assert.equal(await p.locator(".side a[data-route=work]").isVisible(), false);
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("Professional is never offered to Professional, in the app or on the public pages", async () => {
  const p = await page(pro);
  await at(p, "/app#settings/account");
  await p.waitForSelector("#plan-title:has-text('Professional')");
  assert.equal(await p.isVisible("#buy [data-plan=pro]"), false);
  assert.equal(await p.isVisible("#manage"), true);
  await p.goto(server.url + "/");
  assert.equal(await p.isVisible("#pricing [data-track=trial_click]"), false);
  assert.equal(await p.textContent("[data-signin]"), "Open workspace");
  const f = await page(free);
  await at(f, "/app");
  await f.goto(server.url + "/");
  assert.equal(await f.isVisible("#pricing [data-track=trial_click]"), true);
  for (const x of [p, f]) { assert.deepEqual(x.errors, []); await x.close(); }
});

test("signed out, the app sends you to sign in and back to the same place, the delivery email's link included", async () => {
  const p = await page(null, { width: 390 });
  const link = `/app?client=Alderbrook&from=${day(1)}&to=${day(3)}#work`;
  await p.goto(server.url + link);
  await p.waitForURL(/\/account\?next=/);
  await p.fill("#email", "maya@example.com");
  await p.getByRole("button", { name: "Send code" }).click();
  await p.waitForSelector("#code:visible");
  await p.fill("#code", (await (await server.fake("/fake/mail?to=maya@example.com")).json()).code);
  await p.getByRole("button", { name: "Sign in", exact: true }).click();
  await p.waitForURL((u) => u.pathname === "/app" && u.hash === "#work");
  await p.locator("#w-rows tr").first().waitFor();
  assert.deepEqual([await p.inputValue("#w-client"), await p.inputValue("#w-from"), await p.inputValue("#w-to")], ["Alderbrook", day(1), day(3)]);
  assert.ok(await p.isVisible("#w-resend button"), "Resend for the email's dates");
  // Only the app's own routes: never somewhere else.
  await p.evaluate(() => localStorage.removeItem("ws-session"));
  await p.goto(server.url + "/account?next=" + encodeURIComponent("https://evil.example/app"));
  await p.fill("#email", "maya@example.com");
  await p.getByRole("button", { name: "Send code" }).click();
  await p.waitForSelector("#code:visible"); // the new code is sent: the mail below is it, not the first
  await p.fill("#code", (await (await server.fake("/fake/mail?to=maya@example.com")).json()).code);
  await p.getByRole("button", { name: "Sign in", exact: true }).click();
  await p.waitForURL((u) => u.origin === server.url && u.pathname === "/app");
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("work: Edit opens the entry; billed hours and description change and stay; recorded time doesn't", async () => {
  const p = await page(pro, { width: 390 });
  await at(p, "/app#work/list");
  const row = p.locator("#w-rows tr").first();
  await row.waitFor();
  assert.match(await row.textContent(), /0\.83 h/, "recorded time in decimal hours, as everywhere");
  assert.match(await row.textContent(), /0\.75 h/, "billed time as decimal hours");
  await row.getByRole("link", { name: /^View/ }).click();
  await p.waitForFunction(() => location.hash.startsWith("#entry/") && !document.querySelector("[data-view=entry]").hidden);
  assert.match(await p.textContent("#e-facts"), /0\.83 h/);
  await p.fill("#e-hours", "1.25");
  await p.fill("#e-desc", "Fixed the cart total");
  await p.getByRole("button", { name: "Save" }).click();
  await p.waitForFunction(() => location.hash === "#work");
  await p.reload();
  const again = p.locator("#w-rows tr").first();
  await again.waitFor();
  assert.match(await again.textContent(), /Fixed the cart total/);
  assert.match(await again.textContent(), /1\.25 h/);
  assert.match(await again.textContent(), /Edited/);
  await again.getByRole("link", { name: /^View/ }).click();
  await p.getByRole("button", { name: "Back to recorded hours" }).click();
  await p.waitForFunction(() => document.querySelector("#e-hours").value === "0.75");
  assert.equal(await p.getByRole("button", { name: "Delete", exact: true }).isVisible(), false, "recorded work can't be deleted");
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("settings on a phone: one index of the sections, each a step from it and back", async () => {
  for (const [u, sections] of [[pro, ["Business", "Account & plan", "Connections", "Data & privacy", "Preferences"]], [free, ["Account & plan", "Connections", "Data & privacy", "Preferences"]]]) {
    const p = await page(u, { width: 390 });
    const w = await at(p, "/app#settings");
    assert.deepEqual([w.view, w.hash], ["settings", "#settings"], "the index, on a phone");
    assert.deepEqual(await p.$$eval(".setnav a", (as) => as.filter((a) => a.getBoundingClientRect().height).map((a) => a.textContent)), sections);
    assert.equal(await p.locator("[data-set-panel]:visible").count(), 0);
    for (const a of await p.$$(".setnav a:visible")) assert.ok((await a.boundingBox()).height >= 43.5);
    await p.click(".setnav a[data-set=connections]");
    await p.waitForFunction(() => location.hash === "#settings/connections" && !document.querySelector("[data-set-panel=connections]").hidden);
    assert.equal(await p.isVisible(".setnav"), false, "a section alone");
    await p.click("#set-back");
    await p.waitForFunction(() => location.hash === "#settings" && document.querySelector(".setnav").getBoundingClientRect().height > 0);
    assert.equal(await p.textContent("#crumb"), "Settings");
    assert.deepEqual(p.errors, []);
    await p.close();
  }
});

test("clients: a whole row opens the client; changes not saved are asked about before leaving", async () => {
  const p = await page(pro, { width: 1280 });
  await at(p, "/app#clients");
  await p.locator("#c-rows tr", { hasText: "Alderbrook" }).locator("b").click();
  await p.waitForFunction(() => location.hash === "#clients/Alderbrook" && document.querySelector("#cl-rate"));
  await p.fill("#cl-rate", "125");
  const asked = [];
  p.once("dialog", (d) => { asked.push(d.message()); d.dismiss(); });
  await p.click("[data-view=client] a.btn[href='#clients']");
  await p.waitForFunction(() => location.hash === "#clients/Alderbrook");
  assert.equal(asked.length, 1);
  assert.match(asked[0], /without saving/);
  assert.equal(await p.isVisible("[data-view=client]"), true);
  assert.equal(await p.inputValue("#cl-rate"), "125", "the change is still there");
  await p.getByRole("button", { name: "Save" }).click();
  await p.waitForSelector("#cl-form .status:text('Saved.')");
  await p.click("[data-view=client] a.btn[href='#clients']"); // saved: nothing to ask (a dialog would fail the test)
  await p.waitForFunction(() => location.hash === "#clients" && !document.querySelector("[data-view=clients]").hidden);
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("an entry: an edit not saved is asked about before leaving", async () => {
  const p = await page(pro, { width: 390 });
  await at(p, "/app#work/list");
  await p.locator("#w-rows tr .desc").first().click();
  await p.waitForFunction(() => location.hash.startsWith("#entry/") && !document.querySelector("[data-view=entry]").hidden);
  const entry = await p.evaluate(() => location.hash);
  await p.fill("#e-desc", "Half done");
  const asked = [];
  p.once("dialog", (d) => { asked.push(d.message()); d.dismiss(); });
  await p.click(".tabbar a[data-route=overview]");
  await p.waitForFunction((h) => location.hash === h, entry);
  assert.equal(asked.length, 1);
  assert.equal(await p.inputValue("#e-desc"), "Half done");
  await p.click("#e-save");
  await p.waitForFunction(() => location.hash === "#work" && !document.querySelector("[data-view=work]").hidden);
  assert.deepEqual(p.errors, []);
  await p.close();
});

// A tax row has its own Name and Rate %: saving a client's hourly rate, or your business name, with
// such a row on the form must still save that rate and that name (they once came out blank).
test("with tax rows on the form, a client's rate and your business name are saved", async () => {
  const api = accountApi(server, pro);
  assert.equal((await api("PUT", "/v1/clients/Alderbrook", { taxes: [{ name: "HST/GST", rate: 0, number: "123" }] })).status, 200);
  assert.equal((await api("PATCH", "/v1/settings", { taxes: [{ name: "HST", rate: 13 }] })).status, 200);
  const p = await page(pro, { width: 390 });
  await at(p, "/app#clients/Alderbrook");
  await p.waitForSelector("#cl-rate");
  await p.fill("#cl-rate", "175");
  await p.getByRole("button", { name: "Save" }).click();
  await p.waitForSelector("#cl-form .status:text('Saved.')");
  assert.equal((await api("GET", "/v1/clients/Alderbrook")).body.rate, 175);
  assert.deepEqual((await api("GET", "/v1/clients/Alderbrook")).body.taxes, [{ name: "HST/GST", rate: 0, number: "123" }]);
  await at(p, "/app#settings/business");
  await p.fill("#s-name", "Primeau Consulting");
  await p.locator("[data-view=settings] form:has(#s-name)").getByRole("button", { name: "Save" }).click();
  await p.waitForFunction(() => [...document.querySelectorAll("[data-view=settings] .status")].some((s) => s.textContent === "Saved."));
  const s = (await api("GET", "/v1/settings")).body;
  assert.equal(s.name, "Primeau Consulting");
  assert.deepEqual(s.taxes, [{ name: "HST", rate: 13 }]);
  assert.deepEqual(p.errors, []);
  await p.close();
  assert.equal((await api("PUT", "/v1/clients/Alderbrook", { rate: 100, taxes: null })).status, 200);
});

test("the theme from the account menu: Auto, Light or Dark, kept on this device and the same as in Settings", async () => {
  const p = await page(free, { width: 390 });
  await at(p, "/app#settings/preferences");
  const dark = () => p.evaluate(() => getComputedStyle(document.body).getPropertyValue("--canvas").trim() === "#131b17");
  await p.click(".usermenu summary");
  const menu = p.getByRole("group", { name: "Theme" });
  assert.equal(await menu.getByRole("button", { name: "Auto" }).getAttribute("aria-pressed"), "true");
  await menu.getByRole("button", { name: "Dark" }).click();
  assert.equal(await dark(), true);
  assert.equal(await menu.getByRole("button", { name: "Dark" }).getAttribute("aria-pressed"), "true");
  assert.equal(await p.isChecked("#s-theme input[value=dark]"), true, "Settings says so too");
  await p.reload(); await p.waitForFunction(() => document.querySelector("[data-view]:not([hidden])"));
  assert.equal(await dark(), true, "kept after a reload");
  await p.check("#s-theme input[value=light]");
  assert.equal(await dark(), false);
  await p.click(".usermenu summary");
  assert.equal(await p.getByRole("group", { name: "Theme" }).getByRole("button", { name: "Light" }).getAttribute("aria-pressed"), "true", "the menu follows Settings");
  assert.deepEqual(p.errors ?? [], []);
  await p.close();
});
