// Form pieces shared by Settings and Clients: lists of small records edited as rows of inputs
// (tax registrations, taxes), and the documents' locales.
import { el } from "/ws/core.js";

const SHAPES = {
  taxIds: [["name", "Name", "text"], ["number", "Number", "text"]],
  taxes: [["name", "Name", "text"], ["rate", "Rate %", "number"], ["number", "Number", "text"]],
};
export function rows(box, shape, list = []) {
  box.replaceChildren();
  const add = (item = {}) => {
    const row = el("div", { className: "row" }, ...SHAPES[shape].map(([k, label, type]) => {
      // No name: the form's own fields (a client's rate, your business name) keep theirs alone.
      const i = el("input", { type, placeholder: label, value: item[k] ?? "" });
      i.dataset.k = k;
      if (type === "number") Object.assign(i, { min: 0, max: 100, step: "any" });
      i.setAttribute("aria-label", label);
      return i;
    }));
    const rm = el("button", { type: "button", className: "del", textContent: "Remove" });
    rm.addEventListener("click", () => row.remove());
    row.append(rm);
    plus.before(row);
  };
  const plus = el("button", { type: "button", className: "btn-sm", textContent: shape === "taxes" ? "Add a tax" : "Add a registration" });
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
