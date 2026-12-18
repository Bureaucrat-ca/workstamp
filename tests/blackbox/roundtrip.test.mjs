// What you type and save is what stays. Every form of the app (site/app.html, site/ws/*.js) on
// its fullest state (tax rows and registrations on the form: the state where a business name and
// a client's rate once came out blank): every field is filled with a value that isn't its
// default, saved, and found in the account (GET) and on the form after a reload. Then the optional
// fields are cleared, saved, and found cleared, with nothing else lost. At a phone's width and a
// desktop's. Waits are the app's own signals: its "Saved." status, the screen it goes to, idle().
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { after, before, test } from "node:test";
import { accountApi, closeBrowser, idle, page as newPage, signIn, siteSessionOf, startPlan, startServer, user } from "./harness.mjs";

let server, u, api;
const pad = (n) => String(n).padStart(2, "0");
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const day = (k) => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), k, 10); };
const WIDTHS = [390, 1280];
// One recorded session per width, so each width edits its own.
const SESSION = { 390: "alpha", 1280: "beta" };
// And one left unassigned per width, to say who it is for.
const UNASSIGNED = { 390: ["gamma", 5], 1280: ["delta", 6] };

before(async () => {
  server = await startServer();
  u = user(server);
  u.record({ id: "alpha", cwd: u.work("alder"), start: day(2), minutes: 50, files: ["src/cart.ts"] });
  u.record({ id: "beta", cwd: u.work("alder"), start: day(3), minutes: 95, files: ["src/api.ts"] });
  for (const id of ["alpha", "beta"]) assert.equal(u.ws("assign", `claude-code-${id}`, "Alderbrook").code, 0);
  for (const [id, k] of Object.values(UNASSIGNED)) u.record({ id, cwd: u.work(id), start: day(k), minutes: 40, files: [`src/${id}.ts`] });
  await signIn(server, u, "maya@example.com");
  api = async (method, path, body) => { const r = await accountApi(server, u)(method, path, body); assert.equal(r.status, 200, `${method} ${path}: ${JSON.stringify(r.body)}`); return r.body; };
  await api("PUT", "/v1/clients/Alderbrook", { rate: 100 });
  await startPlan(server, u);
  assert.equal(u.ws("sync").code, 0);
});
after(async () => { server.stop(); await closeBrowser(); });

async function page(width) {
  const p = await newPage({ width });
  await p.goto(server.url + "/contact");
  await p.evaluate(async (s) => { localStorage.setItem("ws-consent", "no"); localStorage.setItem("ws-session", s); }, await siteSessionOf(server, u));
  // A dialog no step expects (a "Leave without saving?" means a save didn't count) fails the test.
  p.on("dialog", (d) => { if (!p.expectDialog) { p.errors.push(`unexpected dialog: ${d.message()}`); d.dismiss(); } else { p.expectDialog = false; d.accept(); } });
  return p;
}
// The app at a route, its screen shown and every request done.
async function at(p, hash) {
  await p.goto(`${server.url}/app${hash}`);
  await p.waitForFunction(() => document.querySelector("[data-view]:not([hidden])"));
  await idle(p);
}
async function reload(p) {
  await p.reload();
  await p.waitForFunction(() => document.querySelector("[data-view]:not([hidden])"));
  await idle(p);
}
// Saves a form and waits for its "Saved.".
async function save(p, form) {
  await p.locator(form).locator("button:not([type=button])").last().click();
  await p.waitForSelector(`${form} .status:text-is("Saved.")`);
  await idle(p);
  assert.equal(await p.locator(`${form} .err`).first().textContent(), "", "no error");
}

// Rows of small records (taxes, tax registrations): replaced by `list`, and read back.
async function fillRows(p, box, list) {
  const b = p.locator(box);
  while (await b.locator(".row").count()) await b.locator(".row .del").first().click();
  for (const item of list) {
    await b.getByRole("button", { name: /^Add/ }).click();
    const row = b.locator(".row").last();
    for (const [k, v] of Object.entries(item)) await row.locator(`[data-k=${k}]`).fill(String(v));
  }
}
const readRows = (p, box) => p.locator(box).evaluate((b) => [...b.querySelectorAll(".row")].map((r) => Object.fromEntries([...r.querySelectorAll("[data-k]")].map((i) => [i.dataset.k, i.value]))));
const values = (p, ids) => p.evaluate((ids) => Object.fromEntries(ids.map((id) => { const e = document.getElementById(id); return [id, e.type === "checkbox" ? e.checked : e.value]; })), ids);
// A form's values as the API holds them: blank rows' fields left out, rates as numbers.
const asApi = (rows) => rows.map((r) => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== "").map(([k, v]) => [k, k === "rate" ? Number(v) : v])));
const asForm = (rows, keys) => rows.map((r) => Object.fromEntries(keys.map((k) => [k, r[k] == null ? "" : String(r[k])])));

// An address on a form (site/ws/forms.js: addressFields): its country first (the region is a list
// for Canada and the US, text elsewhere), then each field; read back as the form shows it.
const ADDRESS = ["street", "unit", "city", "region", "postal", "country"];
async function fillAddress(p, prefix, a) {
  await p.selectOption(`#${prefix}-country`, a.country);
  for (const k of ADDRESS.slice(0, 5)) {
    const id = `#${prefix}-${k}`;
    if (await p.locator(id).evaluate((e) => e.tagName === "SELECT")) await p.selectOption(id, a[k] ?? "");
    else await p.fill(id, a[k] ?? "");
  }
}
const addressShown = (p, prefix) => p.evaluate(([prefix, keys]) => Object.fromEntries(keys.map((k) => [k, document.getElementById(`${prefix}-${k}`).value])), [prefix, ADDRESS]);
const addressForm = (a = {}) => Object.fromEntries(ADDRESS.map((k) => [k, a[k] ?? (k === "country" ? "CA" : "")]));

const SETTINGS_FIELDS = { name: "s-name", email: "s-email", phone: "s-phone", currency: "s-currency", paymentTermsDays: "s-terms", locale: "s-locale", notes: "s-notes" };
const settingsOf = (w) => ({
  name: `Primeau Consulting ${w}`, email: `billing${w}@primeau.example`, phone: `+1 613 555 0${w}`, currency: w === 390 ? "USD" : "EUR",
  address: w === 390 ? { street: `${w} Rue Principale`, unit: "Bureau 200", city: "Gatineau", region: "QC", postal: "J8X 1A1", country: "CA" } : { street: `${w} Broadway`, city: "New York", region: "NY", postal: "10012-3456", country: "US" },
  paymentTermsDays: w === 390 ? 45 : 21, locale: w === 390 ? "fr-CA" : "es-MX", notes: `Merci, ${w}.`,
  taxIds: [{ name: "GST/HST", number: `123456789RT0${w}` }, { name: "QST", number: `1234567890TQ${w}` }],
  taxes: [{ name: "GST", rate: 5, number: `RT${w}` }, { name: "QST", rate: 9.975 }],
});

for (const w of WIDTHS) {
  test(`${w} px: Settings, Business: every field and row saved, in the account and after a reload; cleared, nothing else lost`, async () => {
    // Rows already there, as an owner with taxes has them.
    await api("PATCH", "/v1/settings", { taxes: [{ name: "HST", rate: 13 }], taxIds: [{ name: "BN", number: "1" }], hideAmounts: false });
    const p = await page(w);
    await at(p, "#settings/business");
    const want = settingsOf(w);
    for (const [k, id] of Object.entries(SETTINGS_FIELDS)) {
      if (k === "locale") await p.selectOption(`#${id}`, want[k]);
      else await p.fill(`#${id}`, String(want[k]));
    }
    await fillAddress(p, "s", want.address);
    await fillRows(p, "#s-biz [data-rows=taxIds]", want.taxIds);
    await fillRows(p, "#s-biz [data-rows=taxes]", want.taxes);
    await save(p, "#s-biz");

    const s = await api("GET", "/v1/settings");
    for (const k of Object.keys(want)) assert.deepEqual(s[k], want[k], `the account's ${k}`);
    assert.equal(s.hideAmounts, false, "Preferences untouched");
    // A computer's sync after it keeps every field.
    assert.equal(u.ws("sync").code, 0);
    const synced = await api("GET", "/v1/settings");
    for (const k of Object.keys(want)) assert.deepEqual(synced[k], want[k], `${k} after a computer's sync`);

    await reload(p);
    const shown = await values(p, Object.values(SETTINGS_FIELDS));
    for (const [k, id] of Object.entries(SETTINGS_FIELDS)) assert.equal(shown[id], String(want[k]), `${k} after a reload`);
    assert.deepEqual(await addressShown(p, "s"), addressForm(want.address), "the address after a reload");
    assert.deepEqual(await readRows(p, "#s-biz [data-rows=taxIds]"), asForm(want.taxIds, ["name", "number"]));
    assert.deepEqual(await readRows(p, "#s-biz [data-rows=taxes]"), asForm(want.taxes, ["name", "rate", "number"]));

    // Cleared: every optional field blank, every row removed.
    for (const [k, id] of Object.entries(SETTINGS_FIELDS)) {
      if (k === "name") continue;
      if (k === "locale") await p.selectOption(`#${id}`, "");
      else await p.fill(`#${id}`, "");
    }
    await fillAddress(p, "s", { country: want.address.country });
    await fillRows(p, "#s-biz [data-rows=taxIds]", []);
    await fillRows(p, "#s-biz [data-rows=taxes]", []);
    await save(p, "#s-biz");
    const c = await api("GET", "/v1/settings");
    assert.equal(c.name, want.name, "the name stays");
    for (const k of ["email", "phone", "currency", "address", "paymentTermsDays", "locale", "notes"]) assert.equal(c[k], undefined, `${k} cleared`);
    assert.deepEqual([c.taxIds ?? [], c.taxes ?? []], [[], []], "rows cleared");
    await reload(p);
    const blank = await values(p, Object.values(SETTINGS_FIELDS));
    for (const [k, id] of Object.entries(SETTINGS_FIELDS)) assert.equal(blank[id], k === "name" ? want.name : "", `${k} after a reload`);
    assert.deepEqual(await addressShown(p, "s"), addressForm(), "the address after a reload: blank, in Canada");
    assert.deepEqual([await readRows(p, "#s-biz [data-rows=taxIds]"), await readRows(p, "#s-biz [data-rows=taxes]")], [[], []]);
    assert.deepEqual(p.errors, []);
    await p.close();
  });

  test(`${w} px: Settings, Preferences and Data: theme, hide amounts and keep chats are saved and stay after a reload; off again`, async () => {
    await api("PATCH", "/v1/settings", { name: "Maya Lindqvist", taxes: [{ name: "HST", rate: 13 }], taxIds: [{ name: "BN", number: "1" }], hideAmounts: false, keepChats: false });
    const p = await page(w);
    await at(p, "#settings/preferences");
    await p.getByRole("radio", { name: "Dark" }).check();
    await p.getByRole("checkbox", { name: "Hide amounts" }).check();
    await save(p, "#s-prefs");
    assert.equal((await api("GET", "/v1/settings")).hideAmounts, true);
    await at(p, "#settings/data");
    await p.getByRole("checkbox", { name: "Keep each session's chat" }).check();
    await save(p, "#s-keep");
    const s = await api("GET", "/v1/settings");
    assert.deepEqual([s.hideAmounts, s.keepChats, s.name, s.taxes], [true, true, "Maya Lindqvist", [{ name: "HST", rate: 13 }]], "each saved, nothing else lost");

    await reload(p);
    assert.equal(await p.isChecked("#s-keepchats"), true, "keep chats after a reload");
    await at(p, "#settings/preferences");
    assert.equal(await p.isChecked("#s-hide"), true, "hide amounts after a reload");
    assert.equal(await p.getByRole("radio", { name: "Dark" }).isChecked(), true, "the theme after a reload");
    assert.equal(await p.evaluate(() => document.documentElement.classList.contains("dark")), true, "and applied");

    await p.getByRole("radio", { name: "Auto" }).check();
    await p.getByRole("checkbox", { name: "Hide amounts" }).uncheck();
    await save(p, "#s-prefs");
    await at(p, "#settings/data");
    await p.getByRole("checkbox", { name: "Keep each session's chat" }).uncheck();
    await save(p, "#s-keep");
    const off = await api("GET", "/v1/settings");
    assert.deepEqual([off.hideAmounts, off.keepChats, off.name], [false, false, "Maya Lindqvist"]);
    await reload(p);
    assert.equal(await p.isChecked("#s-keepchats"), false);
    await at(p, "#settings/preferences");
    assert.equal(await p.isChecked("#s-hide"), false);
    assert.equal(await p.getByRole("radio", { name: "Auto" }).isChecked(), true);
    assert.deepEqual(p.errors, []);
    await p.close();
  });

  // Your currency and language are what a client without its own shows: its rate in your
  // currency on the list, your currency and language offered on its form. Right after saving
  // them, and after a reload that never opened Settings.
  test(`${w} px: your currency and language, saved, are what a client without its own shows, at once and after a reload`, async () => {
    const name = `Cedar ${w}`;
    await api("PUT", `/v1/clients/${encodeURIComponent(name)}`, { rate: 80, currency: null, locale: null });
    await api("PATCH", "/v1/settings", { currency: null, locale: null });
    const yours = w === 390 ? ["EUR", "fr-CA", "Canadian French"] : ["GBP", "es-MX", "Mexican Spanish"];
    const shows = async ([currency, , language]) => {
      // The list may first show what it had, then what it loaded: wait for it to settle, then check.
      await p.locator("#c-rows tr", { hasText: name }).waitFor();
      await idle(p);
      assert.match(await p.locator("#c-rows tr", { hasText: name }).textContent(), new RegExp(`80\\.00 ${currency}/h`), "the list");
      await p.locator("#c-rows tr", { hasText: name }).getByRole("link", { name: `Open ${name}` }).click();
      await p.waitForSelector("#cl-currency");
      await idle(p);
      assert.equal(await p.getAttribute("#cl-currency", "placeholder"), currency, "the form's currency");
      assert.equal(await p.locator("#cl-locale option").first().textContent(), language ? `Yours (${language})` : "Yours", "the form's language");
    };
    const p = await page(w);
    await at(p, "#settings/business");
    await p.fill("#s-currency", yours[0]);
    await p.selectOption("#s-locale", yours[1]);
    await save(p, "#s-biz");
    await p.evaluate(() => { location.hash = "#clients"; });
    await shows(yours);
    await at(p, "#clients");
    await reload(p);
    await shows(yours);
    // Cleared: Canadian dollars, and your language unnamed.
    await at(p, "#settings/business");
    await p.fill("#s-currency", "");
    await p.selectOption("#s-locale", "");
    await save(p, "#s-biz");
    await p.evaluate(() => { location.hash = "#clients"; });
    await shows(["CAD", "", ""]);
    assert.deepEqual(p.errors, []);
    await p.close();
  });

  // A tax row partly typed in is saved as typed, or refused with why: never dropped or filled in
  // while the form says Saved.
  test(`${w} px: a tax row without a name, or without a rate, isn't dropped or saved as 0 %: the save says why`, async () => {
    const name = `Birch ${w}`;
    await api("PUT", `/v1/clients/${encodeURIComponent(name)}`, { rate: 90, taxes: [{ name: "HST", rate: 13 }] });
    await api("PATCH", "/v1/settings", { name: "Maya Lindqvist", taxes: [{ name: "HST", rate: 13 }], taxIds: [] });
    const p = await page(w);
    const refused = async (form, why) => {
      await p.locator(form).locator("button:not([type=button])").last().click();
      // Whichever comes: an error, or "Saved." (which would be the bug).
      await p.waitForFunction((f) => [...document.querySelectorAll(`${f} .err, ${f} .status`)].some((e) => e.textContent), form);
      await idle(p);
      assert.equal(await p.locator(`${form} .status`).textContent(), "", "not Saved.");
      assert.match(await p.locator(`${form} .err`).first().textContent(), why);
    };
    for (const [route, form, box, read] of [
      ["#settings/business", "#s-biz", "#s-biz [data-rows=taxes]", async () => (await api("GET", "/v1/settings")).taxes],
      [`#clients/${encodeURIComponent(name)}`, "#cl-form", "#cl-form [data-rows=taxes]", async () => (await api("GET", `/v1/clients/${encodeURIComponent(name)}`)).taxes],
    ]) {
      await at(p, route);
      await p.locator(`${box} .row`).first().waitFor();
      await fillRows(p, box, [{ name: "HST", rate: 13 }, { rate: 5, number: "RT1" }]);
      await refused(form, /tax needs a name/);
      await fillRows(p, box, [{ name: "HST", rate: 13 }, { name: "GST" }]);
      await refused(form, /tax rate must be a number/);
      assert.deepEqual(await read(), [{ name: "HST", rate: 13 }], "the account is unchanged");
      // An empty row (added, nothing typed) is just left out.
      await fillRows(p, box, [{ name: "HST", rate: 13 }, {}]);
      await save(p, form);
      assert.deepEqual(await read(), [{ name: "HST", rate: 13 }]);
      await p.evaluate(() => { location.hash = "#work"; });
      await idle(p);
    }
    // The browser logs each refused save (400): those, and nothing else.
    assert.deepEqual(p.errors.filter((e) => !/status of 400/.test(e)), []);
    assert.equal(p.errors.length, 4);
    await p.close();
  });

  // A client's form: every field, its own taxes on, then off, then every optional field cleared.
  const clientOf = (w) => ({
    email: `ap${w}@northwind.example`, legalName: `Northwind Traders ${w} Inc.`, contact: `Claire Dubé ${w}`, taxId: `EU${w}`,
    address: w === 390 ? { street: `${w} Main Street`, unit: "Suite 12", city: "Burlington", region: "VT", postal: "05401", country: "US" } : { street: `${w} High Street`, city: "Oxford", region: "Oxfordshire", postal: "OX1 4AA", country: "GB" },
    rate: w === 390 ? 137.5 : 142, currency: w === 390 ? "USD" : "GBP", paymentTermsDays: w === 390 ? 20 : 60, locale: w === 390 ? "fr-FR" : "en-GB",
    notes: `PO ${w}`, cycle: w === 390 ? "week" : "2weeks", sendDaysBefore: w === 390 ? 3 : 7,
    taxes: [{ name: "VAT", rate: 20, number: `GB${w}` }, { name: "Levy", rate: 0.5 }],
  });
  const CLIENT_FIELDS = ["email", "legalName", "contact", "taxId", "rate", "currency", "paymentTermsDays", "locale", "notes", "cycle", "sendDaysBefore"];
  async function fillClient(p, want) {
    for (const k of CLIENT_FIELDS) {
      if (k === "locale" || k === "cycle") await p.selectOption(`#cl-${k}`, want[k]);
      else await p.fill(`#cl-${k}`, String(want[k]));
    }
    await fillAddress(p, "cl", want.address);
    await p.getByLabel("Different taxes for this client").check();
    await fillRows(p, "#cl-form [data-rows=taxes]", want.taxes);
  }
  async function checkClient(p, name, want) {
    const c = await api("GET", `/v1/clients/${encodeURIComponent(name)}`);
    for (const k of Object.keys(want)) assert.deepEqual(c[k], want[k], `the account's ${k}`);
    assert.equal(u.ws("sync").code, 0);
    const synced = await api("GET", `/v1/clients/${encodeURIComponent(name)}`);
    for (const k of Object.keys(want)) assert.deepEqual(synced[k], want[k], `${k} after a computer's sync`);
    await reload(p);
    await p.waitForSelector("#cl-rate");
    const shown = await values(p, CLIENT_FIELDS.map((k) => `cl-${k}`));
    for (const k of CLIENT_FIELDS) assert.equal(shown[`cl-${k}`], String(want[k]), `${k} after a reload`);
    assert.deepEqual(await addressShown(p, "cl"), addressForm(want.address), "the address after a reload");
    assert.equal(await p.getByLabel("Different taxes for this client").isChecked(), true);
    assert.deepEqual(await readRows(p, "#cl-form [data-rows=taxes]"), asForm(want.taxes, ["name", "rate", "number"]));
  }
  async function clearClient(p, name, want) {
    // Own taxes off: your default taxes apply; nothing else changes.
    await p.getByLabel("Different taxes for this client").uncheck();
    await save(p, "#cl-form");
    const off = await api("GET", `/v1/clients/${encodeURIComponent(name)}`);
    assert.equal(off.taxes, undefined, "own taxes off");
    for (const k of [...CLIENT_FIELDS, "address"]) assert.deepEqual(off[k], want[k], `${k} kept with taxes off`);
    await reload(p);
    await p.waitForSelector("#cl-rate");
    assert.equal(await p.getByLabel("Different taxes for this client").isChecked(), false);
    assert.equal(await p.inputValue("#cl-rate"), String(want.rate));
    // Every optional field cleared.
    for (const k of CLIENT_FIELDS) {
      if (k === "cycle") continue;
      if (k === "locale") await p.selectOption("#cl-locale", "");
      else await p.fill(`#cl-${k}`, "");
    }
    await fillAddress(p, "cl", { country: want.address.country });
    await save(p, "#cl-form");
    const c = await api("GET", `/v1/clients/${encodeURIComponent(name)}`);
    assert.equal(c.address, undefined, "the address cleared");
    for (const k of CLIENT_FIELDS) if (!["cycle", "sendDaysBefore"].includes(k)) assert.equal(c[k], undefined, `${k} cleared`);
    assert.deepEqual([c.cycle, c.sendDaysBefore ?? 0], [want.cycle, 0], "the cycle stays; days early back to none");
    await reload(p);
    await p.waitForSelector("#cl-rate");
    const shown = await values(p, CLIENT_FIELDS.map((k) => `cl-${k}`));
    for (const k of CLIENT_FIELDS) assert.equal(shown[`cl-${k}`], k === "cycle" ? want.cycle : k === "sendDaysBefore" ? "0" : "", `${k} after a reload`);
    assert.deepEqual(await addressShown(p, "cl"), addressForm(), "the address after a reload: blank, in Canada");
  }

  // An address typed before the fields that didn't read cleanly: the form says to check it, with
  // the fields found filled in. Saving other changes keeps it as typed; changing it saves the fields.
  test(`${w} px: an address kept as typed: "Check this address", the fields found filled in; kept until changed`, async () => {
    const name = `Typed ${w}`, typed = `Alderbrook Market Ltd.\n${w} King Street West\nToronto ON M5V 1K4`;
    await api("PUT", `/v1/clients/${encodeURIComponent(name)}`, { rate: 90, address: typed });
    const p = await page(w);
    await at(p, `#clients/${encodeURIComponent(name)}`);
    await p.waitForSelector("#cl-rate");
    assert.equal(await p.locator("#cl-form").getByText("Check this address").isVisible(), true);
    assert.deepEqual(await addressShown(p, "cl"), addressForm({ city: "Toronto", region: "ON", postal: "M5V 1K4", country: "CA" }));
    await p.fill("#cl-contact", "Jordan");
    await save(p, "#cl-form");
    assert.deepEqual((await api("GET", `/v1/clients/${encodeURIComponent(name)}`)).address.legacy, typed, "kept as typed");
    await p.fill("#cl-street", `${w} King Street West`);
    await save(p, "#cl-form");
    assert.deepEqual((await api("GET", `/v1/clients/${encodeURIComponent(name)}`)).address, { street: `${w} King Street West`, city: "Toronto", region: "ON", postal: "M5V 1K4", country: "CA" });
    await reload(p);
    await p.waitForSelector("#cl-rate");
    assert.equal(await p.locator("#cl-form").getByText("Check this address").count(), 0);
    assert.deepEqual(p.errors, []);
    await p.close();
  });

  test(`${w} px: a client: every field and its own taxes saved, in the account and after a reload; taxes off, then cleared, nothing else lost`, async () => {
    const name = `Northwind ${w}`;
    await api("PUT", `/v1/clients/${encodeURIComponent(name)}`, { rate: 90, taxes: [{ name: "HST/GST", rate: 0, number: "123" }] });
    const p = await page(w);
    await at(p, `#clients/${encodeURIComponent(name)}`);
    await p.waitForSelector("#cl-rate");
    const want = clientOf(w);
    await fillClient(p, want);
    await save(p, "#cl-form");
    await checkClient(p, name, want);
    await clearClient(p, name, want);
    assert.deepEqual(p.errors, []);
    await p.close();
  });

  test(`${w} px: a new client: added, then every field saved, in the account and after a reload`, async () => {
    const name = `Fernhill Dental ${w}`;
    const p = await page(w);
    await at(p, "#clients");
    await p.fill("#c-new", name);
    await p.getByRole("button", { name: "Add client" }).click();
    await p.waitForFunction((n) => decodeURIComponent(location.hash) === `#clients/${n}` && document.querySelector("#cl-rate"), name);
    await idle(p);
    assert.equal((await api("GET", "/v1/clients")).clients.some((c) => c.name === name), true);
    const want = clientOf(w);
    await fillClient(p, want);
    await save(p, "#cl-form");
    await checkClient(p, name, want);
    // The list after a reload: its rate in its currency, its cycle and days early.
    await at(p, "#clients");
    const row = p.locator("#c-rows tr", { hasText: name });
    assert.match(await row.textContent(), new RegExp(`${want.rate.toFixed(2).replace(".", "\\.")} ${want.currency}/h`));
    assert.match(await row.textContent(), new RegExp(`${w === 390 ? "Every week" : "Every 2 weeks"}, ${want.sendDaysBefore} d early`));
    // Deleted: gone from the account and, after a reload, from the list.
    await row.getByRole("link", { name: `Open ${name}` }).click();
    await p.waitForSelector("#cl-rate");
    p.expectDialog = true;
    await p.getByRole("button", { name: "Delete client" }).click();
    await p.waitForFunction(() => location.hash === "#clients" && !document.querySelector("[data-view=clients]").hidden);
    await idle(p);
    assert.equal((await api("GET", "/v1/clients")).clients.some((c) => c.name === name), false);
    await reload(p);
    assert.equal(await p.locator("#c-rows tr", { hasText: name }).count(), 0);
    assert.deepEqual(p.errors, []);
    await p.close();
  });

  // A fixed-fee client: Billing set to Fixed fee shows the fee's fields only (no rate); saved,
  // in the account, after a computer's sync and after a reload; back to Per hour clears them. The
  // invoice description is either billing's: it stays.
  const FEE_FIELDS = ["feePerYear", "feeFrom", "feeUntil", "hoursPerWeek", "invoiceDescription"];
  const feeOf = (w) => ({ feePerYear: w === 390 ? 400000 : 120000.5, feeFrom: "2026-11-16", feeUntil: w === 390 ? "2027-11-15" : "2027-06-30", hoursPerWeek: w === 390 ? 37.5 : 20, invoiceDescription: `Consulting services ${w}: backend and ML infrastructure` });
  // Its unpaid time: a date, hours and a note per row, Add and Remove.
  const unpaidOf = (w) => [{ date: "2026-12-12", hours: 4, note: `Friday afternoon ${w}` }, { date: "2026-12-18", hours: w === 390 ? 8 : 7.5 }];
  const UNPAID = "#cl-form [data-rows=unpaid]";
  test(`${w} px: a fixed-fee client: its fee, dates and description saved, in the account and after a reload; per hour again clears them`, async () => {
    const name = `Northwind ${w}`;
    await api("PUT", `/v1/clients/${encodeURIComponent(name)}`, { rate: 90, currency: "CAD" });
    const p = await page(w);
    await at(p, `#clients/${encodeURIComponent(name)}`);
    await p.waitForSelector("#cl-billing", { state: "attached" });
    assert.equal(await p.inputValue("#cl-billing"), "hour");
    // One "Billing" on screen: the section's heading; the choice is named for screen readers.
    assert.equal(await p.locator("#cl-form").getByText("Billing", { exact: true }).count(), 1, "no second Billing label");
    assert.equal(await p.getByRole("group", { name: "Billing", exact: true }).count(), 1, "the choice is named Billing");
    assert.ok(await p.getByRole("button", { name: "Fixed fee", exact: true }).isVisible(), "both choices in sight");
    assert.equal(await p.isVisible("#cl-rate"), true);
    assert.equal(await p.isVisible("#cl-feePerYear"), false, "per hour: no fee fields");
    assert.deepEqual([await p.isVisible("#cl-hoursPerWeek"), await p.locator(UNPAID).isVisible()], [false, false], "per hour: no hours a week, no unpaid time");
    await p.getByRole("button", { name: "Fixed fee", exact: true }).click();
    assert.equal(await p.isVisible("#cl-rate"), false, "fixed fee: no rate");
    const want = feeOf(w);
    for (const k of FEE_FIELDS) await p.fill(`#cl-${k}`, String(want[k]));
    assert.equal(await p.locator(UNPAID).isVisible(), true, "fixed fee: its unpaid time");
    // A row added and removed again leaves nothing; then the two rows.
    await fillRows(p, UNPAID, [{ date: "2026-12-01", hours: 1 }]);
    await p.locator(`${UNPAID} .row .del`).click();
    await fillRows(p, UNPAID, unpaidOf(w));
    await save(p, "#cl-form");
    const c = await api("GET", `/v1/clients/${encodeURIComponent(name)}`);
    for (const k of FEE_FIELDS) assert.deepEqual(c[k], want[k], `the account's ${k}`);
    assert.deepEqual(c.unpaid, unpaidOf(w), "the account's unpaid time");
    assert.equal(c.rate, undefined, "a fixed-fee client keeps no rate");
    assert.equal(c.currency, "CAD", "nothing else lost");
    assert.equal(u.ws("sync").code, 0);
    const synced = await api("GET", `/v1/clients/${encodeURIComponent(name)}`);
    for (const k of FEE_FIELDS) assert.deepEqual(synced[k], want[k], `${k} after a computer's sync`);
    assert.deepEqual(synced.unpaid, unpaidOf(w), "unpaid time after a computer's sync");
    await reload(p);
    await p.waitForSelector("#cl-billing", { state: "attached" });
    assert.equal(await p.inputValue("#cl-billing"), "fixed");
    const shown = await values(p, FEE_FIELDS.map((k) => `cl-${k}`));
    for (const k of FEE_FIELDS) assert.equal(shown[`cl-${k}`], String(want[k]), `${k} after a reload`);
    assert.deepEqual(await readRows(p, UNPAID), asForm(unpaidOf(w), ["date", "hours", "note"]), "unpaid time after a reload");
    // The list: its fee a year, no "Set rate".
    await at(p, "#clients");
    const row = p.locator("#c-rows tr", { hasText: name });
    assert.match(await row.textContent(), /\/yr/);
    assert.equal(await row.locator(".setrate").count(), 0, "a fixed fee is not a missing rate");
    // Per hour again: the fee's fields cleared, the rate saved.
    await at(p, `#clients/${encodeURIComponent(name)}`);
    await p.waitForSelector("#cl-billing", { state: "attached" });
    await p.getByRole("button", { name: "Per hour", exact: true }).click();
    await p.fill("#cl-rate", "120");
    await save(p, "#cl-form");
    const back = await api("GET", `/v1/clients/${encodeURIComponent(name)}`);
    assert.deepEqual([back.rate, ...FEE_FIELDS.map((k) => back[k]), back.unpaid], [120, undefined, undefined, undefined, undefined, want.invoiceDescription, undefined], "the fee's fields and unpaid time cleared");
    await reload(p);
    await p.waitForSelector("#cl-billing", { state: "attached" });
    assert.deepEqual([await p.inputValue("#cl-billing"), await p.inputValue("#cl-rate")], ["hour", "120"]);
    assert.deepEqual(p.errors, []);
    await p.close();
  });

  test(`${w} px: a client's max hours per cycle: saved, kept after a reload, cleared when emptied`, async () => {
    const name = `Spot ${w}`;
    await api("PUT", `/v1/clients/${encodeURIComponent(name)}`, { rate: 90 });
    const p = await page(w);
    await at(p, `#clients/${encodeURIComponent(name)}`);
    await p.getByLabel("Max hours per cycle").fill("30");
    await save(p, "#cl-form");
    assert.equal((await api("GET", `/v1/clients/${encodeURIComponent(name)}`)).maxHours, 30);
    await reload(p);
    assert.equal(await p.getByLabel("Max hours per cycle").inputValue(), "30");
    await p.getByLabel("Max hours per cycle").fill("");
    await save(p, "#cl-form");
    assert.equal((await api("GET", `/v1/clients/${encodeURIComponent(name)}`)).maxHours, undefined, "no limit");
    assert.deepEqual(p.errors, []);
    await p.close();
  });

  test(`${w} px: who a session is for, said in the work log (a new client, then one you have), is in the account and stays after a reload`, async () => {
    const [id, k] = UNASSIGNED[w], date = iso(day(k)), name = `Oak ${w}`;
    const read = async () => (await api("GET", `/v1/entries?from=${date}&to=${date}`)).entries.find((e) => e.session?.endsWith(id));
    const p = await page(w);
    await at(p, "#work/list");
    const ask = p.getByRole("combobox", { name: `Who is this for, ${date}` });
    await ask.selectOption({ label: "New client…" });
    await p.getByRole("textbox", { name: `New client, ${date}` }).fill(name);
    await p.locator("#w-ask-rows").getByRole("button", { name: "Add" }).click();
    await p.waitForFunction((d) => !document.querySelector(`[aria-label="Who is this for, ${d}"]`), date);
    await idle(p);
    assert.deepEqual([(await read()).client, (await read()).clientHow], [name, "you"]);
    assert.equal((await api("GET", "/v1/clients")).clients.some((c) => c.name === name), true);
    await reload(p);
    assert.equal(await p.locator("#w-rows tr", { has: p.locator("small", { hasText: name }) }).count(), 1, "in the log, under its client");

    await api("PATCH", `/v1/entries/${encodeURIComponent((await read()).key)}`, { client: null });
    await reload(p);
    await ask.selectOption("Alderbrook");
    await p.waitForFunction((d) => !document.querySelector(`[aria-label="Who is this for, ${d}"]`), date);
    await idle(p);
    assert.equal((await read()).client, "Alderbrook");
    await reload(p);
    assert.equal(await ask.count(), 0, "not asked again");
    assert.deepEqual(p.errors, []);
    await p.close();
  });

  test(`${w} px: a recorded entry: billed hours, description, billable and client saved, in the account and after a reload; back to recorded`, async () => {
    await api("PUT", "/v1/clients/Cedar%20Bookkeeping", { rate: 80 });
    const { entries } = await api("GET", `/v1/entries?from=${iso(day(1))}&to=${iso(day(28))}`);
    const before = entries.find((e) => e.session?.endsWith(SESSION[w]));
    const p = await page(w);
    await at(p, `#entry/${encodeURIComponent(before.key)}`);
    await p.waitForFunction(() => !document.querySelector("#e-form").hidden && document.querySelector("#e-hours").value);
    await p.selectOption("#e-client", "Cedar Bookkeeping");
    await p.fill("#e-hours", "2.75");
    await p.fill("#e-desc", `Fixed the cart total ${w}`);
    await p.getByRole("checkbox", { name: "Billable", exact: true }).uncheck();
    await p.click("#e-save");
    await p.waitForFunction(() => location.hash === "#work" && !document.querySelector("[data-view=work]").hidden);
    await idle(p);
    const read = async () => (await api("GET", `/v1/entries?from=${iso(day(1))}&to=${iso(day(28))}`)).entries.find((e) => e.key === before.key);
    const want = { client: "Cedar Bookkeeping", hours: 2.75, description: `Fixed the cart total ${w}`, billable: false };
    for (const [k, v] of Object.entries(want)) assert.deepEqual((await read())[k], v, `the account's ${k}`);

    await at(p, `#entry/${encodeURIComponent(before.key)}`);
    await reload(p);
    await p.waitForFunction(() => !document.querySelector("#e-form").hidden);
    assert.deepEqual(await values(p, ["e-client", "e-hours", "e-desc", "e-billable"]), { "e-client": want.client, "e-hours": "2.75", "e-desc": want.description, "e-billable": false });

    // Back: the recorded hours and description, billable, the first client.
    await p.getByRole("button", { name: "Back to recorded hours" }).click();
    await p.waitForFunction(() => document.querySelector("#e-hours-reset").hidden);
    await idle(p);
    await p.getByRole("button", { name: "Back to recorded description" }).click();
    await p.waitForFunction(() => document.querySelector("#e-desc-reset").hidden);
    await idle(p);
    await p.selectOption("#e-client", "Alderbrook");
    await p.getByRole("checkbox", { name: "Billable", exact: true }).check();
    await p.click("#e-save");
    await p.waitForFunction(() => location.hash === "#work" && !document.querySelector("[data-view=work]").hidden);
    await idle(p);
    const back = await read();
    for (const k of ["client", "hours", "description", "billable", "edited"]) assert.deepEqual(back[k], before[k], `${k} as recorded`);
    assert.deepEqual(p.errors, []);
    await p.close();
  });

  test(`${w} px: work added by hand: added, edited and deleted; each in the account and after a reload`, async () => {
    await api("PUT", "/v1/clients/Cedar%20Bookkeeping", { rate: 80 });
    const desc = `Planning call ${w}`, date = iso(day(4));
    const p = await page(w);
    await at(p, "#work/list");
    await p.click("#w-add-open");
    await p.selectOption("#a-client", "Alderbrook");
    await p.fill("#a-date", date);
    await p.fill("#a-hours", "1.75");
    await p.fill("#a-desc", desc);
    await p.locator("#w-add").getByRole("button", { name: "Add" }).click();
    await p.locator("#w-rows tr", { hasText: desc }).waitFor();
    await idle(p);
    const find = async () => (await api("GET", `/v1/entries?from=${iso(day(1))}&to=${iso(day(28))}`)).entries.find((e) => e.kind === "manual" && e.description.startsWith(desc));
    const m = await find();
    assert.deepEqual([m.client, m.date, m.hours, m.description, m.billable], ["Alderbrook", date, 1.75, desc, true]);
    await reload(p);
    assert.match(await p.locator("#w-rows tr", { hasText: desc }).textContent(), /1\.75 h/);

    await at(p, `#entry/${m.key}`);
    await p.waitForFunction(() => !document.querySelector("#e-form").hidden && document.querySelector("#e-hours").value);
    await p.selectOption("#e-client", "Cedar Bookkeeping");
    await p.fill("#e-hours", "3.5");
    await p.fill("#e-desc", `${desc}, longer`);
    await p.getByRole("checkbox", { name: "Billable", exact: true }).uncheck();
    await p.click("#e-save");
    await p.waitForFunction(() => location.hash === "#work" && !document.querySelector("[data-view=work]").hidden);
    await idle(p);
    const edited = await find();
    assert.deepEqual([edited.key, edited.client, edited.date, edited.hours, edited.description, edited.billable], [m.key, "Cedar Bookkeeping", date, 3.5, `${desc}, longer`, false]);
    await at(p, `#entry/${m.key}`);
    await reload(p);
    await p.waitForFunction(() => !document.querySelector("#e-form").hidden);
    assert.deepEqual(await values(p, ["e-client", "e-hours", "e-desc", "e-billable"]), { "e-client": "Cedar Bookkeeping", "e-hours": "3.5", "e-desc": `${desc}, longer`, "e-billable": false });

    p.expectDialog = true;
    await p.click("#e-delete");
    await p.waitForFunction(() => location.hash === "#work" && !document.querySelector("[data-view=work]").hidden);
    await idle(p);
    assert.equal(await find(), undefined, "deleted from the account");
    await reload(p);
    assert.equal(await p.locator("#w-rows tr", { hasText: desc }).count(), 0, "and from the log");
    assert.deepEqual(p.errors, []);
    await p.close();
  });

  test(`${w} px: the work log's filters and an API key's name stay after a reload`, async () => {
    const p = await page(w);
    await at(p, "#work/list");
    await p.fill("#w-from", iso(day(2)));
    await p.fill("#w-to", iso(day(20)));
    await p.selectOption("#w-client", "Alderbrook");
    await p.selectOption("#w-status", "billable");
    await idle(p);
    await reload(p);
    assert.deepEqual(await values(p, ["w-from", "w-to", "w-client", "w-status"]), { "w-from": iso(day(2)), "w-to": iso(day(20)), "w-client": "Alderbrook", "w-status": "billable" });
    await p.evaluate(() => sessionStorage.removeItem("ws-work"));

    await at(p, "#settings/connections");
    const name = `Script ${w}`;
    await p.fill("#key-name", name);
    await p.getByRole("button", { name: "Make a key" }).click();
    await p.waitForSelector("#key-made:not([hidden])");
    await idle(p);
    await p.click("#key-done");
    await reload(p);
    assert.equal(await p.locator("#key-list li", { hasText: name }).count(), 1, "the key, by its name");
    p.expectDialog = true;
    await p.getByRole("button", { name: `Delete the key ${name}` }).click();
    await p.waitForFunction((n) => ![...document.querySelectorAll("#key-list li")].some((li) => li.textContent.includes(n)), name);
    await idle(p);
    await reload(p);
    assert.equal(await p.locator("#key-list li", { hasText: name }).count(), 0);
    assert.deepEqual(p.errors, []);
    await p.close();
  });

  // Payment (Settings, Business; the client's choice): a Canadian direct deposit added with fake
  // numbers, chosen for a client, shown masked after a reload (on the list, the client and the
  // method's form), printed in full on the invoice's PDF. Then, signed in more than 5 minutes ago,
  // removing it asks to sign in again (Google) and then goes through.
  // Skipped at 1280 px: it ran the file past its 90 s timeout on CI (run 49955924618, 1e9be2e); owner's rule.
  test(`${w} px: a payment method: added, chosen for a client, masked after a reload, in full on the invoice; an old sign-in asked again`, { skip: w === 1280 && "timed out on CI" }, async () => {
    const account = { 390: "1234567053", 1280: "7654321088" }[w], label = `Payroll ${w}`;
    const p = await newPage({ width: w });
    await p.goto(server.url + "/contact");
    await p.evaluate(async (s) => { localStorage.setItem("ws-consent", "no"); localStorage.setItem("ws-session", s); }, await siteSessionOf(server, u, { fresh: true }));
    p.on("dialog", (d) => { if (!p.expectDialog) { p.errors.push(`unexpected dialog: ${d.message()}`); d.dismiss(); } else { p.expectDialog = false; d.accept(); } });

    await at(p, "#settings/business");
    await p.getByRole("button", { name: "Add a payment method" }).click();
    await p.selectOption("#pay-country", "CA");
    await p.selectOption("#pay-type", "eft");
    await p.fill("#pay-label", label);
    for (const [k, v] of [["institution", "999"], ["transit", "12345"], ["account", account], ["holder", "Jordan Sample"]]) await p.fill(`#pay-${k}`, v);
    await p.locator("#pay-form").getByRole("button", { name: "Save" }).click();
    await p.waitForSelector(`#pay-list li:has-text("${label}")`);
    await idle(p);
    assert.equal(await p.textContent("#pay-err"), "");
    const m = (await api("GET", "/v1/payment")).methods.find((x) => x.label === label);
    assert.deepEqual([m.type, m.country, m.institution, m.transit, m.account, m.holder], ["eft", "CA", "•••", "•••", "•••" + account.slice(-3), "•••ple"]);

    await at(p, "#clients/Alderbrook");
    await p.locator("#cl-form").getByRole("checkbox", { name: new RegExp(label) }).check();
    await save(p, "#cl-form");
    assert.deepEqual((await api("GET", "/v1/clients/Alderbrook")).paymentMethods, [m.id]);
    await reload(p);
    assert.equal(await p.locator("#cl-form").getByRole("checkbox", { name: new RegExp(label) }).isChecked(), true, "chosen after a reload");

    await at(p, "#settings/business");
    assert.match(await p.textContent(`#pay-list li[data-id="${m.id}"]`), new RegExp(`${label} · •••${account.slice(-3)}`));
    await p.locator(`#pay-list li[data-id="${m.id}"]`).getByRole("button", { name: /^Edit/ }).click();
    assert.deepEqual(await values(p, ["pay-institution", "pay-transit", "pay-account", "pay-holder"]), { "pay-institution": "•••", "pay-transit": "•••", "pay-account": "•••" + account.slice(-3), "pay-holder": "•••ple" }, "the form shows it masked");
    assert.ok(!(await p.content()).includes(account), "the full number is nowhere on the page");
    await p.click("#pay-cancel");

    // The invoice's PDF (the preview's file: nothing is made) has the numbers in full.
    await at(p, "#make");
    await p.selectOption("#m-client", "Alderbrook");
    await p.waitForSelector("#m-pdf:not([hidden])");
    await idle(p);
    const download = p.waitForEvent("download");
    await p.click("#m-pdf");
    const text = execFileSync("pdftotext", [await (await download).path(), "-"], { encoding: "utf8" }).replace(/\s+/g, " ");
    assert.ok(text.includes(`PAYMENT Direct deposit (EFT) Institution 999 · Transit 12345 · Account ${account} Account holder: Jordan Sample`), text);

    // Signed in 6 minutes ago: removing it asks to sign in again, then goes through.
    await server.advance(6 * 60_000);
    await at(p, "#settings/business");
    await p.evaluate(() => (window.fakeGoogleEmail = "maya@example.com"));
    p.expectDialog = true;
    await p.locator(`#pay-list li[data-id="${m.id}"]`).getByRole("button", { name: /^Remove/ }).click();
    const again = p.locator("dialog.reauth");
    await again.getByRole("button", { name: "Sign in with Google" }).click();
    await p.waitForSelector(`#pay-status:text-is("Removed.")`);
    await idle(p);
    assert.equal((await api("GET", "/v1/payment")).methods.some((x) => x.id === m.id), false);
    assert.equal(await again.count(), 0, "the sign-in closed");
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, "no sideways scroll");
    // The one error the browser logs: the server's 401 that asked to sign in again.
    assert.deepEqual(p.errors, ["Failed to load resource: the server responded with a status of 401 (Unauthorized)"]);
    await p.close();
  });
}
