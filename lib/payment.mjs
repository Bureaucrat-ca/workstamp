// Payment methods: how an invoice says to pay you (decided 2026-12-14). Several per account; each
// client chooses which print on its invoice. The kinds and their fields are in site/ws/paytypes.js;
// the kinds offered depend on the bank's country (by default, your business address's).
//
// Checked here, where they come in (the API, the MCP server: lib/api.mjs). Sensitive values
// (paytypes.js: SENSITIVE: account numbers, transit, institution, routing, IBAN, sort code,
// e-Transfer and Zelle email or phone, the holder, other text) are kept encrypted on the account
// (server/payment.mjs) and are only ever shown masked (•••053: maskedOf), except on the invoice's
// PDF (paymentLines). An error never repeats a value: it can be shown, logged or read by an agent.
//
// Stored: { id, type, country, label?, <plain fields>, sealed: { <field>: { k, v, last } }, added,
// changed }: k the data key it was sealed with, v the ciphertext, last its last 3 characters (or ""
// for a value under 7: too much of it).
import { COUNTRIES } from "../site/ws/regions.js";
import { FIELDS, IBAN_LENGTH, SENSITIVE, TYPES, typesFor } from "../site/ws/paytypes.js";
import { EMAIL, Invalid } from "./book.mjs";
import { t } from "./i18n.mjs";

const fail = (m) => { throw new Invalid(m); };
export const MAX_METHODS = 10;
const CONTROL = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const digits = (s) => String(s).replace(/[\s-]/g, "");
const compact = (s) => String(s).replace(/\s+/g, "").toUpperCase();

// --- Checks --------------------------------------------------------------------------------------

// A US routing (ABA) number: 9 digits, 3·(d1+d4+d7) + 7·(d2+d5+d8) + (d3+d6+d9) a multiple of 10.
export function abaValid(s) {
  if (typeof s !== "string" || !/^\d{9}$/.test(s)) return false;
  const d = [...s].map(Number);
  return (3 * (d[0] + d[3] + d[6]) + 7 * (d[1] + d[4] + d[7]) + (d[2] + d[5] + d[8])) % 10 === 0;
}
// An IBAN (spaces allowed, any case): its country's length (SWIFT's registry) and mod 97 = 1.
export function ibanValid(s) {
  if (typeof s !== "string") return false;
  const v = compact(s);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(v) || IBAN_LENGTH[v.slice(0, 2)] !== v.length) return false;
  const moved = (v.slice(4) + v.slice(0, 4)).replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let r = 0;
  for (const ch of moved) r = (r * 10 + Number(ch)) % 97;
  return r === 1;
}
// A UK sort code: 6 digits in any spacing, written 12-34-56; null otherwise. (Its modulus check
// needs the banks' own tables, which aren't public: the digits are what can be checked.)
export function sortCode(s) {
  const v = digits(s ?? "").trim();
  return /^\d{6}$/.test(v) ? `${v.slice(0, 2)}-${v.slice(2, 4)}-${v.slice(4)}` : null;
}
// A BIC (SWIFT code): 4 letters (the bank), a country, 2 letters or digits, maybe 3 more (a branch).
export const bicValid = (s) => typeof s === "string" && /^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}(?:[A-Z0-9]{3})?$/.test(compact(s)) && (COUNTRIES.includes(compact(s).slice(4, 6)) || compact(s).slice(4, 6) === "XK");

const PRIVATE_HOST = /^(?:localhost|.*\.local|.*\.internal|\d+\.\d+\.\d+\.\d+|\[.*\])$/i;
// One field's value, checked for its kind; never repeating it in an error.
function field(type, k, v) {
  if (typeof v !== "string") fail(`${k} must be text`);
  const s = v.trim();
  const len = (min, max, what = `${k} must be ${min === max ? min : `${min} to ${max}`} digits`) => { const d = digits(s); if (!new RegExp(`^\\d{${min},${max}}$`).test(d)) fail(what); return d; };
  const words = (max) => { if (!s) fail(`${k} can't be blank`); if (s.length > max) fail(`${k} is too long (at most ${max} characters)`); if (CONTROL.test(s.replace(/\n/g, ""))) fail(`${k} has a character it can't have`); return s.replace(/[ \t]+/g, " "); };
  switch (k) {
    case "institution": return len(3, 3);
    case "transit": return len(5, 5);
    case "routing": { const d = len(9, 9, "routing number must be 9 digits"); if (!abaValid(d)) fail("routing number isn't valid (its check digit doesn't match)"); return d; }
    case "sortCode": return sortCode(s) ?? fail("sort code must be 6 digits, like 12-34-56");
    case "account":
      if (type === "eft") return len(7, 12);
      if (type === "uk") return len(8, 8);
      if (type === "intlwire") {
        const c = compact(s);
        if (/^[A-Z]{2}\d{2}[A-Z0-9]{11,}$/.test(c) && IBAN_LENGTH[c.slice(0, 2)]) { if (!ibanValid(c)) fail("account isn't a valid IBAN (its check digits don't match)"); return c; }
        if (!/^[A-Z0-9]{4,34}$/.test(c)) fail("account must be 4 to 34 letters or digits (an account number or IBAN)");
        return c;
      }
      return len(4, 17);
    case "iban": { const c = compact(s); if (!ibanValid(c)) fail("IBAN isn't valid (its length or check digits don't match)"); return c; }
    case "bic": { const c = compact(s); if (!bicValid(c)) fail("BIC must be 8 or 11 letters and digits, like ABCDCAT2XXX"); return c; }
    case "email": { if (s.length > 200 || !EMAIL.test(s)) fail("email must be an email address like pay@example.com"); return s; }
    case "phone": { const d = s.replace(/[\s().-]/g, ""); if (!/^\+?\d{10,15}$/.test(d)) fail("phone must be a phone number of 10 to 15 digits"); return d; }
    case "holder": return words(120);
    case "bankName": return words(120);
    case "bankAddress": return words(300);
    case "text": { const w = words(300); if (w.split("\n").length > 6) fail("text is at most 6 lines"); return w; }
    case "accountType": { if (!["checking", "savings"].includes(s)) fail("accountType must be checking or savings"); return s; }
    case "url": {
      let u;
      try { u = new URL(s); } catch { u = null; }
      if (!u || u.protocol !== "https:" || u.username || u.password || !u.hostname.includes(".") || PRIVATE_HOST.test(u.hostname) || s.length > 500 || /\s/.test(s)) fail("link must be an https address, like https://buy.stripe.com/...");
      return u.href;
    }
  }
  fail(`unknown field: ${k}`);
}

// The masked form of a value: •••053 (its last 3 characters), or ••• for one under 7 characters
// (spaces and dashes not counted: a sort code, 12-34-56, is 6).
export const lastOf = (v) => { const core = String(v).replace(/[\s-]/g, ""); return core.length >= 7 ? core.slice(-3) : ""; };
export const mask = (v) => `•••${lastOf(v)}`;
const maskOfStored = (s) => `•••${s?.last || ""}`;

// A method as the API takes it, checked: { type, country?, label?, ...its fields }. old: the stored
// method being changed (then type and country stay; a field left out, or sent back masked as
// shown, keeps its value). country: the default (your business address's). Returns { type,
// country, plain: { label?, ...plain fields }, secrets: { field: value } (new values only), kept:
// [sensitive fields kept as they are] }; plain fields set to null are left out.
export function parseMethod(body, { country: home = "CA", old = null } = {}) {
  if (!body || typeof body !== "object" || Array.isArray(body)) fail("a payment method must be an object");
  const type = old ? old.type : body.type;
  if (old && body.type != null && body.type !== old.type) fail("type can't change: remove this method and add another");
  if (old && body.country != null && body.country !== old.country) fail("country can't change: remove this method and add another");
  if (!TYPES[type]) fail(`type must be one of ${Object.keys(TYPES).join(", ")}`);
  const country = old ? old.country : body.country == null ? home : String(body.country).toUpperCase();
  if (!COUNTRIES.includes(country)) fail("country must be a 2-letter code like CA, US or GB");
  if (!typesFor(country).includes(type)) fail(`${TYPES[type].name} isn't offered for a bank in ${country}: choose one of ${typesFor(country).join(", ")}`);
  const fields = TYPES[type].fields;
  // id, added and changed, as read back, may come along: they are the server's, and ignored.
  const extra = Object.keys(body).filter((k) => !["type", "country", "label", "id", "added", "changed", ...fields].includes(k));
  if (extra.length) fail(`unknown field${extra.length > 1 ? "s" : ""} for ${type}: ${extra.join(", ")}`);
  const plain = {}, secrets = {}, kept = [];
  if (body.label != null) {
    if (typeof body.label !== "string") fail("label must be text");
    const l = body.label.trim();
    if (l.length > 60) fail("label is too long (at most 60 characters)");
    if (CONTROL.test(l)) fail("label has a character it can't have");
    if (l) plain.label = l;
  } else if (old?.label && !("label" in body)) plain.label = old.label;
  for (const k of fields) {
    const sensitive = SENSITIVE.includes(k), v = body[k];
    if (v === undefined) {
      if (sensitive && old?.sealed?.[k]) kept.push(k);
      else if (!sensitive && old?.[k] != null) plain[k] = old[k];
      continue;
    }
    if (v === null || (typeof v === "string" && !v.trim())) continue;
    if (sensitive && typeof v === "string" && v.trim().startsWith("•")) {
      if (old?.sealed?.[k] && v.trim() === maskOfStored(old.sealed[k])) { kept.push(k); continue; }
      fail(`${k}: type the whole number or value (a masked one keeps the stored value only as shown)`);
    }
    (sensitive ? secrets : plain)[k] = field(type, k, v);
  }
  const has = (k) => k in secrets || k in plain || kept.includes(k);
  const { oneOf } = TYPES[type];
  if (oneOf) {
    const given = oneOf.filter(has);
    if (!given.length) fail(`${TYPES[type].name} needs ${oneOf.join(" or ")}`);
    if (given.length > 1) {
      // A change that gives one keeps only it: an email given replaces the phone kept.
      const fresh = given.filter((k) => k in secrets);
      if (!old || fresh.length !== 1) fail(`${TYPES[type].name} takes ${oneOf.join(" or ")}, not both`);
      for (const k of given) if (k !== fresh[0]) kept.splice(kept.indexOf(k), 1);
    }
  }
  for (const k of fields) if (!oneOf?.includes(k) && !FIELDS[k].optional && !has(k)) fail(`${TYPES[type].name} needs ${k}`);
  return { type, country, plain, secrets, kept };
}

// A stored method as the app, the API and the agent see it: masked values, the plain fields.
export function maskedOf(m) {
  const { sealed = {}, ...rest } = m;
  const out = { id: rest.id, type: rest.type, country: rest.country };
  if (rest.label) out.label = rest.label;
  for (const k of TYPES[rest.type]?.fields || []) {
    if (sealed[k]) out[k] = maskOfStored(sealed[k]);
    else if (rest[k] != null) out[k] = rest[k];
  }
  return { ...out, added: rest.added, changed: rest.changed };
}

// A method's short name and masked value, for lists and the email about changes: "Direct deposit
// (EFT) •••053".
export function summaryOf(m) {
  const v = maskedOf(m);
  const key = { etransfer: v.email ? "email" : "phone", zelle: v.email ? "email" : "phone", iban: "iban", link: "url", other: "text", eft: "account", ach: "account", wire: "account", uk: "account", intlwire: "account" }[m.type];
  return `${TYPES[m.type].name}${v.label ? ` (${v.label})` : ""} ${v[key] ?? ""}`.trim();
}

// --- On the invoice ------------------------------------------------------------------------------

const group4 = (s) => s.replace(/(.{4})(?=.)/g, "$1 ");
const phoneText = (p) => { const d = p.replace(/^\+?1(?=\d{10}$)/, ""); return /^\d{10}$/.test(d) ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : p; };
// One method's words on the invoice, in its language, every value in full: { title (null for a
// one-line method), lines: [{ label?, text, url?, strong? }] }; strong: the label is the method's
// name (a one-line method), else a detail's ("Account holder: "). m: the method, values opened.
export function paymentLines(m, locale = "en-CA") {
  const w = (k, v) => t(locale, k, v);
  const pair = (k, v) => `${w(k)} ${v}`;
  const joined = (...parts) => ({ text: parts.filter(Boolean).join(" · ") });
  const holder = m.holder ? [{ label: w("payHolder"), text: m.holder }] : [];
  switch (m.type) {
    case "etransfer": case "zelle":
      return { title: null, lines: [{ label: w(m.type === "zelle" ? "payZelle" : "payEtransfer"), text: m.email || phoneText(m.phone || ""), strong: true }] };
    case "eft": return { title: w("payEft"), lines: [joined(pair("payInstitution", m.institution), pair("payTransit", m.transit), pair("payAccount", m.account)), ...holder] };
    case "ach": return { title: w("payAch"), lines: [{ text: `${pair("payRouting", m.routing)} · ${pair("payAccount", m.account)}${m.accountType ? ` (${w(m.accountType === "savings" ? "paySavings" : "payChecking")})` : ""}` }, ...holder] };
    case "wire": return { title: w("payWire"), lines: [joined(pair("payRouting", m.routing), pair("payAccount", m.account)), { label: w("payBank"), text: m.bankName }] };
    case "uk": return { title: w("payBankTransfer"), lines: [joined(pair("paySortCode", m.sortCode), pair("payAccount", m.account)), ...holder] };
    case "iban": return { title: w("payBankTransfer"), lines: [joined(`IBAN ${group4(m.iban)}`, m.bic ? `BIC ${m.bic}` : null), ...holder] };
    case "intlwire": return { title: w("payIntlWire"), lines: [joined(`SWIFT/BIC ${m.bic}`, pair("payAccount", m.account)), { label: w("payBank"), text: [m.bankName, m.bankAddress].filter(Boolean).join(", ") }] };
    case "link": return { title: null, lines: [{ label: w("payOnline"), text: m.url, url: m.url, strong: true }] };
    case "other": return { title: null, lines: String(m.text || "").split("\n").map((l) => ({ text: l.trim() })).filter((l) => l.text) };
  }
  return { title: null, lines: [] };
}
