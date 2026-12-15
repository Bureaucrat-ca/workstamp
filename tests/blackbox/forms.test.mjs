// Every form of the signed-in app, checked for the mistake that once saved a business name and
// a client's rate blank (tax rows' inputs named name and rate, so form.elements.name was a list
// that read as ""). Each screen is loaded on its fullest state (tax rows and registrations, an
// entry recorded and one added by hand, a client with its own taxes), and each form on it:
//   - has no two controls sharing a name (a group of checkboxes or of radios is one control);
//   - has each named control read by its save (its value or checked read, or matched by name,
//     while its submit runs), so a field shown is a field saved;
//   - is never read as form.elements[k] where k gives a list (RadioNodeList), anywhere, at load
//     or at save.
//   - reads each shown row's fields (taxes, a fixed fee's unpaid time) when it is saved.
// Its saves never reach the account: every request but a read is refused here.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { accountApi, closeBrowser, idle, page as newPage, signIn, siteSessionOf, startPlan, startServer, user } from "./harness.mjs";

let server, pro, free, keys;
const day = (k) => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), k, 10); };
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

before(async () => {
  server = await startServer();
  pro = user(server);
  pro.record({ id: "alpha", cwd: pro.work("alder"), start: day(2), minutes: 50, files: ["a.ts"] });
  assert.equal(pro.ws("assign", "claude-code-alpha", "Alderbrook").code, 0);
  await signIn(server, pro, "maya@example.com");
  const api = async (m, path, body) => { const r = await accountApi(server, pro)(m, path, body); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
  await api("PATCH", "/v1/settings", { name: "Maya Lindqvist", address: { street: "3 Example Dr", unit: "Suite 4", city: "Ottawa", region: "ON", postal: "K1A 0A1" }, currency: "CAD", taxes: [{ name: "GST", rate: 5, number: "1" }, { name: "QST", rate: 9.975 }], taxIds: [{ name: "GST/HST", number: "123" }] });
  // A client's address typed before the fields, kept as typed: the form's "Check this address" state.
  await api("PUT", "/v1/clients/Alderbrook", { rate: 100, address: "Alderbrook Market Ltd.\n400 King Street West\nToronto ON M5V 1K4", email: "ap@alder.example", taxes: [{ name: "HST", rate: 13, number: "2" }] });
  const manual = await api("POST", "/v1/entries", { client: "Alderbrook", date: iso(day(3)), hours: 1.5, description: "Planning call" });
  await startPlan(server, pro);
  // A payment method (fake numbers; a change needs the site's session), chosen for the client.
  const pm = await server.api("POST", "/v1/payment", { type: "eft", institution: "999", transit: "12345", account: "1234567053", holder: "Jordan Sample" }, await siteSessionOf(server, pro));
  assert.equal(pm.status, 200, JSON.stringify(pm.body));
  await api("PUT", "/v1/clients/Alderbrook", { paymentMethods: [pm.body.id] });
  // A fixed-fee client with its hours a week and unpaid time: the form's fixed-fee state.
  await api("PUT", "/v1/clients/Boreal", { feePerYear: 400000, hoursPerWeek: 37.5, unpaid: [{ date: iso(day(1)), hours: 4, note: "Dentist" }, { date: iso(day(2)), hours: 8 }] });
  assert.equal(pro.ws("sync").code, 0);
  const recorded = (await api("GET", `/v1/entries?from=${iso(day(1))}&to=${iso(day(28))}`)).entries.find((e) => e.kind === "recorded");
  keys = { recorded: recorded.key, manual: manual.key };
  free = user(server);
  await signIn(server, free, "alex@example.com");
});
after(async () => { server.stop(); await closeBrowser(); });

// Watches the page from its first script: reads of a control's value while a form's submit runs,
// and every form.elements[k] that is a list.
function watch() {
  const g = (window.__forms = { reading: null, read: new Set(), lists: [] });
  const qsa = Element.prototype.querySelectorAll;
  const spy = (proto, prop) => {
    const d = Object.getOwnPropertyDescriptor(proto, prop);
    Object.defineProperty(proto, prop, { ...d, get() { if (g.reading) g.read.add(this); return d.get.call(this); } });
  };
  for (const p of ["value", "checked", "valueAsNumber", "valueAsDate"]) spy(HTMLInputElement.prototype, p);
  spy(HTMLTextAreaElement.prototype, "value");
  for (const p of ["value", "selectedIndex", "selectedOptions"]) spy(HTMLSelectElement.prototype, p);
  // Controls found by their name while a submit runs ([name=doc]:checked) are read too.
  for (const C of [Element, Document]) for (const m of ["querySelector", "querySelectorAll"]) {
    const f = C.prototype[m];
    C.prototype[m] = function (sel) {
      if (g.reading) for (const [, n] of String(sel).matchAll(/\[name=["']?([\w-]+)/g)) for (const e of qsa.call(g.reading, `[name="${n}"]`)) g.read.add(e);
      return f.call(this, sel);
    };
  }
  const list = (form, k, v) => { if (v instanceof RadioNodeList) g.lists.push(`#${form.id || form.parentElement?.closest("[id]")?.id || "?"}: elements.${String(k)} is a list of ${v.length}`); return v; };
  const named = HTMLFormControlsCollection.prototype.namedItem;
  HTMLFormControlsCollection.prototype.namedItem = function (k) { return list(this.__form || {}, k, named.call(this, k)); };
  const elements = Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, "elements");
  Object.defineProperty(HTMLFormElement.prototype, "elements", {
    ...elements,
    get() {
      const form = this, real = elements.get.call(this);
      real.__form = form;
      return new Proxy(real, { get(t, k) { const v = Reflect.get(t, k, t); return typeof v === "function" ? v.bind(t) : typeof k === "string" ? list(form, k, v) : v; } });
    },
  });
}

async function page(u, width = 1280) {
  const p = await newPage({ width });
  await p.addInitScript(watch);
  await p.goto(server.url + "/contact");
  await p.evaluate((s) => { localStorage.setItem("ws-consent", "no"); localStorage.setItem("ws-session", s); }, await siteSessionOf(server, u));
  // Saves are refused: a form's submit runs its code and changes nothing.
  await p.route((url) => /^\/(v1|api)\//.test(url.pathname), (r) => (r.request().method() === "GET" ? r.continue() : r.abort()));
  p.on("dialog", (d) => d.dismiss());
  return p;
}

// The forms of the screen shown: what's wrong with each.
const check = (p) => p.evaluate(() => {
  const g = window.__forms, problems = [];
  const view = document.querySelector("[data-view]:not([hidden])");
  for (const form of [...view.querySelectorAll("form")]) {
    const id = `#${form.id || form.parentElement.closest("[id]")?.id || "?"}`;
    const controls = [...form.elements].filter((c) => c.name && !["button", "submit", "reset", "fieldset", "output"].includes(c.type));
    const byName = Map.groupBy(controls, (c) => c.name);
    for (const [name, list] of byName) if (list.length > 1 && !(list.every((c) => c.type === "radio") || list.every((c) => c.type === "checkbox"))) problems.push(`${id}: ${list.length} controls named "${name}"`);
    g.read = new Set(); g.reading = form;
    try { form.dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true })); } finally { g.reading = null; }
    for (const [name, list] of byName) if (!list.some((c) => g.read.has(c))) problems.push(`${id}: "${name}" isn't read when the form is saved`);
    // Rows of small records (taxes, unpaid time) have no names: each shown row's fields are read too.
    for (const i of form.querySelectorAll("[data-rows] .row input")) if (i.checkVisibility() && !g.read.has(i)) problems.push(`${id}: a row's ${i.dataset.k} isn't read when the form is saved`);
  }
  const named = Object.fromEntries([...view.querySelectorAll("form")].map((f) => [f.id || f.parentElement.closest("[id]")?.id || "?", [...f.elements].map((c) => c.name).filter(Boolean)]));
  return { forms: view.querySelectorAll("form").length, problems, lists: g.lists.splice(0), named };
});

// Each problem once, with the first route it was found on (Settings' panels share one page).
async function screens(u, routes, width) {
  const p = await page(u, width);
  const all = new Map(), named = {};
  let forms = 0;
  for (const [route, ready] of routes) {
    await p.goto(`${server.url}/app${route}`);
    await p.waitForFunction(() => document.querySelector("[data-view]:not([hidden])"));
    await idle(p);
    if (ready) await p.waitForFunction(ready);
    // Every list read at load counts too, before the saves.
    const loaded = await p.evaluate(() => window.__forms.lists.splice(0));
    const r = await check(p);
    forms += r.forms;
    Object.assign(named, r.named);
    for (const x of [...loaded.map((x) => `${x} (at load)`), ...r.problems, ...r.lists.map((x) => `${x} (at save)`)]) if (!all.has(x)) all.set(x, route);
  }
  await p.close();
  return { problems: [...all].map(([x, route]) => `${route}: ${x}`), forms, named };
}

for (const width of [390, 1280]) test(`${width} px: Professional: every screen's forms: no shared names, every named control saved, no form.elements list`, async () => {
  const { problems, forms, named } = await screens(pro, [
    ["#overview"], ["#overview/analytics"], ["#work"],
    [`#entry/${encodeURIComponent(keys.recorded)}`, () => document.querySelector("#e-hours").value],
    [`#entry/${keys.manual}`, () => document.querySelector("#e-hours").value],
    ["#documents"], ["#make", null], ["#clients"],
    ["#clients/Alderbrook", () => document.querySelectorAll("#cl-form .row").length === 1 && document.querySelector("#cl-form [name=paymentMethods]:checked")],
    ["#clients/Boreal", () => document.querySelectorAll("#cl-form [data-rows=unpaid] .row").length === 2],
    ["#settings/business", () => document.querySelectorAll("#s-biz .row").length === 3 && document.querySelector("#pay-list li[data-id]")],
    ["#settings/preferences"], ["#settings/account"], ["#settings/connections"], ["#settings/data"],
  ], width);
  assert.ok(forms >= 15, `the forms were found (${forms})`);
  assert.deepEqual(problems, []);
  // The address's fields are among the controls checked, on your business and on a client.
  const ADDRESS = ["street", "unit", "city", "region", "postal", "country"];
  for (const form of ["s-biz", "cl-form"]) assert.deepEqual(ADDRESS.filter((k) => !named[form]?.includes(k)), [], `#${form}'s address fields`);
  // Payment: the method's form (its country, kind, label and the kind's fields) and a client's choice.
  assert.deepEqual(["country", "type", "label", "email", "phone"].filter((k) => !named["pay-form"]?.includes(k)), [], "#pay-form's fields");
  assert.ok(named["cl-form"].includes("paymentMethods"), "the client's payment methods");
  assert.ok(named["cl-form"].includes("hoursPerWeek"), "a fixed fee's hours a week");
});

test("a free account: home and its settings' forms", async () => {
  const { problems, forms } = await screens(free, [["#home"], ["#settings/account"], ["#settings/connections"], ["#settings/data"]]);
  assert.ok(forms >= 3, `the forms were found (${forms})`);
  assert.deepEqual(problems, []);
});
