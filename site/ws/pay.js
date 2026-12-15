// Payment (Settings, Business): how your invoices say to pay you. The methods (GET /v1/payment),
// each shown with its kind, label and masked value; added and changed in a form whose kinds follow
// the bank's country (site/ws/paytypes.js); removed after you confirm. Changes go with the site
// session and may ask you to sign in again first (core.js: fresh). Values are never shown: a
// sensitive field is filled with its masked value, which, left as it is, keeps the stored one.
// Each client chooses which methods print on its invoice (paymentChoices, in its form).
import { $, el, call, fresh, showErr, say } from "/ws/core.js";
import { COUNTRY_ORDER } from "/ws/forms.js";
import { FIELDS, SENSITIVE, TYPES, typesFor } from "/ws/paytypes.js";

export const payment = { methods: [], country: "CA" };
export async function loadPayment() {
  Object.assign(payment, await call("GET", "/v1/payment"));
  return payment.methods;
}

// A method in a few words: its kind, its label, its main value (masked).
const MAIN = { etransfer: ["email", "phone"], zelle: ["email", "phone"], eft: ["account"], ach: ["account"], wire: ["account"], uk: ["account"], iban: ["iban"], intlwire: ["account"], link: ["url"], other: ["text"] };
export const methodName = (m) => TYPES[m.type]?.name || m.type;
export const methodFacts = (m) => [m.label, ...MAIN[m.type].map((k) => m[k]).filter(Boolean).slice(0, 1)].filter(Boolean);

// --- Settings: the list and the form ----------------------------------------------------------------
const form = $("pay-form"), list = $("pay-list");
let editing = null; // the method being changed, or null for a new one

export async function showPayment() {
  showErr($("pay-err"));
  try { await loadPayment(); } catch (e) { return showErr($("pay-err"), e); }
  list.replaceChildren(...(payment.methods.length ? payment.methods.map((m) => {
    const edit = el("button", { type: "button", className: "btn-sm", textContent: "Edit" });
    const del = el("button", { type: "button", className: "btn-sm", textContent: "Remove" });
    edit.setAttribute("aria-label", `Edit ${methodName(m)}`);
    del.setAttribute("aria-label", `Remove ${methodName(m)}`);
    edit.addEventListener("click", () => open(m));
    del.addEventListener("click", async () => {
      if (!confirm(`Remove ${methodName(m)}? It leaves every client's invoice.`)) return;
      showErr($("pay-err"));
      try { await fresh("DELETE", `/v1/payment/${encodeURIComponent(m.id)}`); say($("pay-status"), "Removed."); showPayment(); } catch (e) { showErr($("pay-err"), e); }
    });
    return el("li", { dataset: { id: m.id } }, el("span", {}, el("b", { textContent: methodName(m) }), el("small", {}, ...methodFacts(m).flatMap((f, i) => [i ? " · " : "", el("span", { className: f.length <= 24 ? "nw" : "", textContent: f })]))), el("div", { className: "acts" }, edit, del));
  }) : [el("li", { className: "muted", textContent: "None." })]));
}

const country = form.elements.country, type = form.elements.type;
country.replaceChildren(...COUNTRY_ORDER.map(([c, n]) => el("option", { value: c, textContent: n })));
// The kinds offered for the country chosen, keeping the one chosen when it still is.
function kinds() {
  const was = type.value;
  type.replaceChildren(...typesFor(country.value).map((t) => el("option", { value: t, textContent: TYPES[t].name })));
  if ([...type.options].some((o) => o.value === was)) type.value = was;
  fields();
}
// The chosen kind's fields; values: a method's (masked where sensitive).
function fields(values = {}) {
  $("pay-fields").replaceChildren(...TYPES[type.value].fields.map((k) => {
    const f = FIELDS[k], id = `pay-${k}`;
    const control = f.choices
      ? el("select", { id, name: k }, ...f.choices.map(([v, t]) => el("option", { value: v, textContent: t, selected: v === values[k] })))
      : el("input", { id, name: k, value: values[k] ?? "", ...f.input, ...(f.optional ? { placeholder: "Optional" } : {}) });
    // A masked value is selected whole, so typing replaces it.
    if (SENSITIVE.includes(k)) control.addEventListener("focus", () => control.select());
    return el("div", { className: k === "text" || k === "url" || k === "bankAddress" ? "wide" : "" }, el("label", { htmlFor: id, textContent: f.label }), control);
  }));
}
country.addEventListener("change", kinds);
type.addEventListener("change", () => fields());
country.value = "CA";
kinds();

function open(m = null) {
  editing = m;
  showErr($("pay-err")); say($("pay-status"));
  country.value = m?.country || payment.country || "CA";
  country.disabled = type.disabled = !!m;
  kinds();
  if (m) { type.value = m.type; fields(m); }
  form.elements.label.value = m?.label || "";
  form.hidden = false;
  $("pay-add").hidden = true;
  (m ? form.elements.label : country).focus();
}
function close() { form.hidden = true; $("pay-add").hidden = false; editing = null; }
$("pay-add").addEventListener("click", () => open());
$("pay-cancel").addEventListener("click", close);

form.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const err = $("pay-err"), go = form.querySelector("button:not([type=button])");
  showErr(err); say($("pay-status"));
  // Every field is read: blank is null; a masked one goes back as shown and keeps its value.
  const body = { type: type.value, country: country.value, label: form.elements.label.value.trim() || null };
  for (const k of TYPES[type.value].fields) { const v = form.elements[k].value.trim(); body[k] = v === "" ? null : v; }
  go.disabled = true;
  try {
    if (editing) await fresh("PATCH", `/v1/payment/${encodeURIComponent(editing.id)}`, body);
    else await fresh("POST", "/v1/payment", body);
    close();
    say($("pay-status"), "Saved.");
    await showPayment();
  } catch (e) { showErr(err, e); }
  go.disabled = false;
});

// --- A client's choice ------------------------------------------------------------------------------
// Checkboxes for the account's methods, the client's checked (none by default); read(): the ids.
export function paymentChoices(c, methods) {
  const box = el("div", { className: "checks" }, ...methods.map((m) => el("label", {},
    el("input", { type: "checkbox", name: "paymentMethods", value: m.id, checked: (c.paymentMethods || []).includes(m.id) }),
    el("span", {}, methodName(m), el("small", { className: "muted", textContent: methodFacts(m).length ? ` · ${methodFacts(m).join(" · ")}` : "" })))));
  if (!methods.length) box.append(el("p", { className: "hint" }, el("a", { href: "#settings/business", textContent: "Add a payment method" })));
  // In the order the account lists them.
  const read = () => [...box.querySelectorAll("[name=paymentMethods]:checked")].map((i) => i.value);
  return { box, read };
}
