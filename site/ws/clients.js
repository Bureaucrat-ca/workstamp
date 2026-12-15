// Clients (Professional): the list (GET /v1/clients) and one client's settings (PUT
// /v1/clients/<name>): what goes on their invoice, their rate or fixed fee (with its hours a week and
// unpaid time), terms and language, their delivery
// (billing cycle and days early: the three documents emailed to you), and their own taxes.
// Deleting a client keeps its work in the record.
import { $, el, call, me, enc, clients, loadClients, money, showErr, blankNull, watch, saved } from "/ws/core.js";
import { rows, readRows, localeOptions, localeName, addressFields } from "/ws/forms.js";
import { cycleText } from "/ws/docs.js";
import { setWork } from "/ws/work.js";
import { loadPayment, paymentChoices } from "/ws/pay.js";

export async function showList() {
  showErr($("c-err"));
  try { await loadClients(); } catch (e) { return showErr($("c-err"), e); }
  $("c-rows").replaceChildren(...clients.map((c) => {
    const open = el("a", { className: "btn btn-sm", href: `#clients/${enc(c.name)}`, textContent: "Open" });
    open.setAttribute("aria-label", `Open ${c.name}`);
    // The whole row opens the client (Open stays, for the keyboard).
    const tr = el("tr", { className: "go" },
      el("td", { className: "c-who c-first" }, el("b", { textContent: c.name })),
      c.feePerYear != null ? el("td", { className: "n c-end", textContent: `${me.hide ? "••••" : money(c.feePerYear, c.currency || defaults.currency)}/yr` })
      : c.rate ? el("td", { className: "n c-end", textContent: `${me.hide ? "••••" : money(c.rate, c.currency || defaults.currency)}/h` })
        : el("td", { className: "n c-end" }, el("a", { className: "setrate", href: `#clients/${enc(c.name)}/rate`, textContent: "Set rate", ariaLabel: `Set ${c.name}'s rate` })),
      el("td", { className: "nw", textContent: cycleText(c) + (c.cycle !== "off" && c.sendDaysBefore ? `, ${c.sendDaysBefore} d early` : ""), dataset: { label: "Billing" } }),
      el("td", { className: "c-wide muted", textContent: c.email || "" }),
      el("td", { className: "c-act c-push" }, open));
    tr.addEventListener("click", (ev) => { if (!ev.target.closest("a, button") && !getSelection()?.toString()) location.hash = open.getAttribute("href"); });
    return tr;
  }));
  $("c-rows").closest("table").hidden = !clients.length;
  $("c-none").hidden = clients.length > 0;
}

$("s-add").addEventListener("submit", async (ev) => {
  ev.preventDefault(); showErr($("c-err"));
  const name = $("c-new").value.trim();
  try { await call("PUT", `/v1/clients/${enc(name)}`, {}); $("c-new").value = ""; await loadClients(); location.hash = `#clients/${enc(name)}`; } catch (e) { showErr($("c-err"), e); }
});

// Your settings' currency and language: what a client without its own uses. Taken from your
// settings each time they're read or saved (the app's start, Settings), never only in Settings.
export const defaults = { currency: "CAD", locale: "" };
export const yourDefaults = (s) => Object.assign(defaults, { currency: s.currency || "CAD", locale: s.locale || "" });

const CYCLES = [["week", "Every week"], ["2weeks", "Every 2 weeks"], ["month", "Every month"], ["off", "Off: no email"]];
// #clients/<name>/rate: at the rate, focused.
export async function showClient(name, at) {
  $("cl-name").textContent = name;
  try { await loadClients(); } catch {}
  const c = clients.find((x) => x.name === name);
  if (!c) { $("cl-form").replaceChildren(el("p", { className: "err", textContent: "No such client. " }, el("a", { href: "#clients", textContent: "All clients" }))); return; }
  $("cl-work").onclick = () => setWork({ client: c.name });
  let methods = [];
  try { methods = await loadPayment(); } catch {}
  $("cl-form").replaceChildren(clientForm(c, methods));
  if (at === "rate") { $("cl-rate").scrollIntoView({ block: "center" }); $("cl-rate").focus({ preventScroll: true }); }
}

// methods: the account's payment methods, to choose which print on this client's invoice.
function clientForm(c, methods = []) {
  const id = (k) => `cl-${k}`;
  const field = (k, label, props = {}, wide = false) => el("div", wide ? { className: "wide" } : {}, el("label", { htmlFor: id(k), textContent: label }), el(props.rows ? "textarea" : "input", { id: id(k), name: k, value: c[k] ?? "", ...props }));
  const address = addressFields("cl", c.address);
  const paying = paymentChoices(c, methods);
  const own = el("input", { type: "checkbox", name: "ownTaxes", checked: Array.isArray(c.taxes) });
  const taxBox = el("div", { className: "rowsel", dataset: { rows: "taxes" } });
  rows(taxBox, "taxes", c.taxes || []);
  taxBox.hidden = !own.checked;
  own.addEventListener("change", () => { taxBox.hidden = !own.checked; });
  // Billing: per hour (a rate) or a fixed fee (a year's fee and its dates); only the chosen one's
  // fields show, and saving clears the other's. The invoice line's words show for both.
  // Under the section's own "Billing" heading: named for screen readers, no second label.
  // Two buttons, both in sight (a dropdown reading "Per hour" didn't look like a choice); the
  // choice itself is a hidden field the save reads.
  const choice = el("input", { type: "hidden", id: id("billing"), name: "billing", value: c.feePerYear != null ? "fixed" : "hour" });
  const seg = el("div", { className: "seg", role: "group", ariaLabel: "Billing" }, ...[["hour", "Per hour"], ["fixed", "Fixed fee"]].map(([v, t]) => {
    const b = el("button", { type: "button", textContent: t });
    b.dataset.v = v;
    b.addEventListener("click", () => { if (choice.value === v) return; choice.value = v; choice.dispatchEvent(new Event("input", { bubbles: true })); showBilling(); });
    return b;
  }));
  const billing = el("div", {}, choice, seg);
  // Per hour: the rate, and the most hours a cycle bills (lib/book.mjs: capHours; empty: no limit).
  const hourly = [field("rate", "Rate per hour", { type: "number", min: 0, step: "any" }), field("maxHours", "Max hours per cycle", { type: "number", min: 0, step: "any" })];
  // A fixed fee's unpaid time: rows of date, hours and note (lib/book.mjs: parseUnpaid).
  const unpaidBox = el("div", { className: "rowsel", dataset: { rows: "unpaid" } });
  rows(unpaidBox, "unpaid", c.unpaid || []);
  const fixed = [field("feePerYear", "Fee per year", { type: "number", min: 0, step: "any" }), field("feeFrom", "Fee from", { type: "date" }), field("feeUntil", "Fee until", { type: "date" }),
    field("hoursPerWeek", "Hours per week", { type: "number", min: 1, max: 80, step: "any", placeholder: "40" }),
    el("fieldset", { className: "wide" }, el("legend", { textContent: "Unpaid time" }), unpaidBox)];
  function showBilling() {
    for (const f of hourly) f.hidden = choice.value !== "hour"; for (const f of fixed) f.hidden = choice.value !== "fixed";
    for (const b of seg.children) b.setAttribute("aria-pressed", String(b.dataset.v === choice.value));
  }
  showBilling();
  const status = el("span", { className: "status", role: "status" });
  const err = el("p", { className: "err", role: "alert", style: "margin:0" });
  const del = el("button", { type: "button", className: "btn-danger", textContent: "Delete client" });
  const save = el("button", { className: "btn-primary", textContent: "Save" });
  const sec = (title, ...kids) => el("div", { className: "sec" }, el("h2", { textContent: title }), ...kids);
  const form = el("form", { className: "box" },
    sec("On the invoice", el("div", { className: "fields" },
      field("legalName", "Legal name (Bill to)", { maxLength: 200, placeholder: c.name }),
      field("email", "Email (on the invoice)", { type: "email" }),
      field("contact", "Contact (Attn)", { maxLength: 120 }),
      field("taxId", "Tax ID"),
      address.box)),
    sec("Billing", el("div", { className: "fields" },
      el("div", { className: "wide" }, billing),
      ...hourly,
      ...fixed,
      field("invoiceDescription", "Invoice description", { maxLength: 400, placeholder: "Professional services" }, true),
      field("currency", "Currency", { maxLength: 3, pattern: "[A-Za-z]{3}", placeholder: defaults.currency }),
      field("paymentTermsDays", "Payment terms (days)", { type: "number", min: 0, max: 365, step: 1 }),
      el("div", {}, el("label", { htmlFor: id("locale"), textContent: "Language" }), localeOptions(el("select", { id: id("locale"), name: "locale" }), c.locale, defaults.locale ? `Yours (${localeName(defaults.locale)})` : "Yours")),
      field("notes", "Invoice notes (instead of yours)", { rows: 2, maxLength: 1000 }, true))),
    sec("Payment", paying.box),
    sec("Delivery", el("div", { className: "fields" },
      el("div", {}, el("label", { htmlFor: id("cycle"), textContent: "Billing cycle" }), el("select", { id: id("cycle"), name: "cycle" }, ...CYCLES.map(([v, t]) => el("option", { value: v, textContent: t, selected: (c.cycle || "month") === v })))),
      field("sendDaysBefore", "Send days early", { type: "number", min: 0, max: 14, step: 1, value: c.sendDaysBefore ?? 0 })),
      el("p", { className: "hint", textContent: "Timesheet and invoice, emailed to you. Forward them to your client." })),
    sec("Taxes", el("label", {}, own, "Different taxes for this client"), el("p", { className: "hint", textContent: "Otherwise your default taxes apply." }), taxBox),
    el("div", { className: "box-foot", style: "justify-content:space-between" }, del, el("div", { className: "acts" }, status, err, save)));
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault(); showErr(err); status.textContent = "";
    const f = form.elements, v = (k) => blankNull(f[k].value.trim());
    // Every field is read; the billing not chosen is cleared.
    const num = (k) => (v(k) == null ? null : Number(v(k)));
    const hour = { rate: num("rate"), maxHours: num("maxHours") }, fee = { feePerYear: num("feePerYear"), feeFrom: v("feeFrom"), feeUntil: v("feeUntil"), hoursPerWeek: num("hoursPerWeek"), unpaid: readRows(unpaidBox, "unpaid") };
    const perHour = f.billing.value === "hour";
    const body = {
      ...(perHour ? { ...hour, ...Object.fromEntries(Object.keys(fee).map((k) => [k, null])) } : { ...fee, ...Object.fromEntries(Object.keys(hour).map((k) => [k, null])) }), currency: v("currency")?.toUpperCase() ?? null, email: v("email"), taxId: v("taxId"), address: address.read(),
      legalName: v("legalName"), contact: v("contact"), notes: v("notes"), locale: v("locale"), invoiceDescription: v("invoiceDescription"),
      paymentTermsDays: v("paymentTermsDays") == null ? null : Number(v("paymentTermsDays")),
      cycle: f.cycle.value, sendDaysBefore: v("sendDaysBefore") == null ? 0 : Number(v("sendDaysBefore")),
      taxes: own.checked ? readRows(taxBox, "taxes") : null,
      paymentMethods: paying.read(),
    };
    save.disabled = true;
    try { Object.assign(c, await call("PUT", `/v1/clients/${enc(c.name)}`, body)); saved(form); status.textContent = "Saved."; } catch (e) { showErr(err, e); }
    save.disabled = false;
  });
  watch(form);
  del.addEventListener("click", async () => {
    if (!confirm(`Delete ${c.name}? Their work stays in the record.`)) return;
    try { await call("DELETE", `/v1/clients/${enc(c.name)}`); saved(form); await loadClients(); location.hash = "#clients"; } catch (e) { showErr(err, e); }
  });
  return form;
}
