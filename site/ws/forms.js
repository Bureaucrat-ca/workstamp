// Form pieces shared by Settings and Clients: lists of small records edited as rows of inputs
// (tax registrations, taxes, a fixed fee's unpaid time), the documents' locales, and a postal address.
import { el } from "/ws/core.js";
import { COUNTRIES, REGIONS } from "/ws/regions.js";

// [key, label, type, input properties?] per field; the add button's words.
const SHAPES = {
  taxIds: [["name", "Name", "text"], ["number", "Number", "text"]],
  taxes: [["name", "Name", "text"], ["rate", "Rate %", "number"], ["number", "Number", "text"]],
  unpaid: [["date", "Date", "date"], ["hours", "Hours", "number", { min: 0, max: 24 }], ["note", "Note", "text", { maxLength: 200 }]],
};
const ADD = { taxIds: "Add a registration", taxes: "Add a tax", unpaid: "Add" };
export function rows(box, shape, list = []) {
  box.replaceChildren();
  const add = (item = {}) => {
    const row = el("div", { className: "row" }, ...SHAPES[shape].map(([k, label, type, props]) => {
      // No name: the form's own fields (a client's rate, your business name) keep theirs alone.
      const i = el("input", { type, placeholder: label, value: item[k] ?? "" });
      i.dataset.k = k;
      if (type === "number") Object.assign(i, { min: 0, max: 100, step: "any" });
      Object.assign(i, props);
      i.setAttribute("aria-label", label);
      return i;
    }));
    const rm = el("button", { type: "button", className: "del", textContent: "Remove" });
    rm.addEventListener("click", () => row.remove());
    row.append(rm);
    plus.before(row);
  };
  const plus = el("button", { type: "button", className: "btn-sm", textContent: ADD[shape] });
  plus.style.justifySelf = "start";
  plus.addEventListener("click", () => add());
  box.append(plus);
  list.forEach(add);
}
// A row as typed: a blank field is left out (never 0), and only a row left wholly blank is
// dropped, so a rate without a name is refused with why (lib/book.mjs), not lost on Save.
export const readRows = (box, shape) => [...box.querySelectorAll(".row")].map((r) => Object.fromEntries(SHAPES[shape].map(([k, , type]) => {
  const v = r.querySelector(`[data-k=${k}]`).value.trim();
  return [k, v === "" ? undefined : type === "number" ? Number(v) : v];
}))).filter((x) => Object.values(x).some((v) => v !== undefined));

// Locales for documents: the language (English, French or Spanish) and how dates, numbers and
// money are written. "" is the default: yours for a client, en-CA for your settings.
const LOCALES = ["en-CA", "en-US", "en-GB", "fr-CA", "fr-FR", "es-ES", "es-MX"];
export const localeName = (l) => new Intl.DisplayNames(["en"], { type: "language" }).of(l);
export function localeOptions(sel, current, blank) {
  const list = current && !LOCALES.includes(current) ? [...LOCALES, current] : LOCALES;
  sel.replaceChildren(el("option", { value: "", textContent: blank }), ...list.map((l) => el("option", { value: l, textContent: localeName(l), selected: l === current })));
  return sel;
}

// A postal address (lib/address.mjs): street and unit, city, province or state, postal code and
// country, laid out compactly. The region is a list for Canada and the US (its label and the
// postal code's follow the country), text elsewhere. An address kept as typed (it didn't read
// into the fields) says "Check this address" and how it was typed, the fields found filled in; until one is changed,
// saving keeps it as typed. read(): the fields to save (every control read), null when blank, or
// undefined to leave a kept-as-typed address as it is.
export const COUNTRY_ORDER = (() => {
  const name = new Intl.DisplayNames(["en"], { type: "region" });
  const rest = COUNTRIES.filter((c) => c !== "CA" && c !== "US").map((c) => [c, name.of(c)]).sort((a, b) => a[1].localeCompare(b[1]));
  return [["CA", name.of("CA")], ["US", name.of("US")], ...rest];
})();
const PLACE = { CA: ["Province", "Postal code"], US: ["State", "ZIP code"] };
export function addressFields(prefix, value) {
  const a = value || {}, id = (k) => `${prefix}-${k}`;
  let changed = false;
  const cell = (k, label, control) => el("div", { className: `a-${k}` }, el("label", { htmlFor: id(k), textContent: label }), control);
  const input = (k, props = {}) => el("input", { id: id(k), name: k, value: a[k] ?? "", ...props });
  const country = el("select", { id: id("country"), name: "country", autocomplete: "country" },
    ...COUNTRY_ORDER.map(([c, n]) => el("option", { value: c, textContent: n, selected: c === (a.country || "CA") })));
  const street = cell("street", "Street", input("street", { autocomplete: "address-line1", maxLength: 200 }));
  const unit = cell("unit", "Unit", input("unit", { autocomplete: "address-line2", maxLength: 40 }));
  const city = cell("city", "City", input("city", { autocomplete: "address-level2", maxLength: 100 }));
  const region = cell("region", "", null), postal = cell("postal", "", input("postal", { autocomplete: "postal-code", maxLength: 20 }));
  // As it was typed, beside the line, so nothing has to be remembered.
  const check = a.legacy ? el("p", { className: "hint a-check" }, el("b", { textContent: "Check this address" }), ` · ${a.legacy.split(/\s*\n\s*/).join(", ")}`) : null;
  // The region's control and the labels for the country chosen, keeping what was there.
  const place = (was) => {
    const c = country.value, list = REGIONS[c], [regionLabel, postalLabel] = PLACE[c] || ["Region", "Postal code"];
    const control = list
      ? el("select", { id: id("region"), name: "region", autocomplete: "address-level1" }, el("option", { value: "", textContent: "" }), ...Object.entries(list).map(([code, n]) => el("option", { value: code, textContent: n, selected: code === was })))
      : el("input", { id: id("region"), name: "region", autocomplete: "address-level1", maxLength: 60, value: was && !REGIONS.CA[was] && !REGIONS.US[was] ? was : "" });
    region.replaceChildren(el("label", { htmlFor: id("region"), textContent: regionLabel }), control);
    postal.querySelector("label").textContent = postalLabel;
    Object.assign(postal.querySelector("input"), { inputMode: c === "US" ? "numeric" : "text", autocapitalize: c === "CA" || c === "GB" ? "characters" : "off" });
  };
  postal.prepend(el("label", { htmlFor: id("postal") }));
  place(a.region ?? "");
  country.addEventListener("change", () => place(region.querySelector("[name=region]").value));
  const box = el("fieldset", { className: "wide" }, el("legend", { textContent: "Address" }), el("div", { className: "addr" }, check, street, unit, city, region, postal, cell("country", "Country", country)));
  box.addEventListener("input", () => { changed = true; if (check) check.hidden = true; });
  const read = () => {
    const out = Object.fromEntries(["street", "unit", "city", "region", "postal", "country"].map((k) => [k, box.querySelector(`[name=${k}]`).value.trim()]));
    if (a.legacy && !changed) return undefined;
    return ["street", "unit", "city", "region", "postal"].some((k) => out[k]) ? out : null;
  };
  return { box, read };
}
