// Postal addresses: your business's and each client's, printed on the invoice.
//
// Stored as fields: { street, unit?, city, region?, postal?, country } (country: ISO 3166
// alpha-2, CA by default; region: a province or territory code for Canada, a state code (or DC)
// for the US, free text elsewhere). Checked where they come in (checkAddress: the API, the MCP
// server, a computer's sync), so what is stored is always valid.
//
// Addresses typed before the fields existed (one string, on one line or several) are read into
// them as far as they parse (fromText). One that doesn't parse cleanly is kept as typed (legacy,
// the stored string), printed as typed, and read back with the fields found so far, so the app
// can ask to check it. Nothing typed is ever lost.
import { COUNTRIES, POSTAL, POSTAL_EXAMPLE, REGIONS } from "../site/ws/regions.js";

export const FIELDS = ["street", "unit", "city", "region", "postal", "country"];
const MAX = { street: 200, unit: 40, city: 100, region: 60, postal: 20, legacy: 400 };

// --- Typed text ---------------------------------------------------------------------------------

// An address typed as text, as documents printed it before the fields: typed on several lines, as
// typed; on one line with commas, the street (with any unit), then "City, Province Postal code",
// then a country.
const CODE = /^[A-Z]{2}$/; // ON, QC, IL
const POSTAL_ANY = /^(?:[A-Z]\d[A-Z] ?\d[A-Z]\d|\d{5}(?:-\d{4})?)$/i;
const hasDigit = (s) => /\d/.test(s);
const isCountryWord = (s) => /^[\p{L} .'’-]+$/u.test(s) && !CODE.test(s);
export function typedLines(address) {
  const text = String(address ?? "").trim();
  if (!text) return [];
  if (/[\r\n]/.test(text)) return text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const parts = text.split(",").map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) return [text];
  const country = parts.length >= 3 && isCountryWord(parts.at(-1)) && hasDigit(parts.at(-2)) ? parts.pop() : null;
  if (parts.length >= 2 && POSTAL_ANY.test(parts.at(-1)) && CODE.test(parts.at(-2))) parts.push(`${parts.splice(-2, 2).join(" ")}`);
  const last = parts.at(-1);
  const withCity = /^[A-Z]{2}(?: |$)/.test(last) && parts.length >= 2;
  const locality = withCity ? `${parts.at(-2)}, ${last}` : last;
  const street = parts.slice(0, withCity ? -2 : -1).join(", ");
  return [street, locality, country].filter(Boolean);
}

// --- Parsing typed text into fields -------------------------------------------------------------

const fold = (s) => String(s).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[.’']/g, "").replace(/\s+/g, " ").trim();
// Country names in English, French and Spanish, and the usual short forms.
let names = null;
const countryNames = () => {
  if (names) return names;
  names = new Map([["usa", "US"], ["us", "US"], ["united states of america", "US"], ["uk", "GB"], ["great britain", "GB"], ["england", "GB"]]);
  for (const lang of ["en", "fr", "es"]) {
    const d = new Intl.DisplayNames([lang], { type: "region" });
    for (const c of COUNTRIES) names.set(fold(d.of(c)), c);
  }
  return names;
};
const countryCode = (s) => countryNames().get(fold(s)) ?? null;
// Provinces' and states' names (and Canada's French ones), by country: [folded name, code].
const FRENCH = { BC: "Colombie-Britannique", NB: "Nouveau-Brunswick", NL: "Terre-Neuve-et-Labrador", NS: "Nouvelle-Écosse", NT: "Territoires du Nord-Ouest", PE: "Île-du-Prince-Édouard", QC: "Québec" };
const regionNames = (country) => [...Object.entries(REGIONS[country]), ...(country === "CA" ? Object.entries(FRENCH) : [])]
  .map(([code, name]) => [fold(name).replace(/-/g, " "), code]).sort((a, b) => b[0].length - a[0].length);

// A Canadian postal code in any spacing, or a ZIP: normalised; null otherwise.
function postalOf(s, country) {
  const t = String(s).trim();
  const ca = t.replace(/\s+/g, "").match(/^([A-Z]\d[A-Z])(\d[A-Z]\d)$/i);
  if (ca && (!country || country === "CA")) return { postal: `${ca[1]} ${ca[2]}`.toUpperCase(), country: "CA" };
  if (POSTAL.US.test(t) && (!country || country === "US")) return { postal: t, country: "US" };
  if (country && !REGIONS[country] && hasDigit(t) && /^[A-Z0-9][A-Z0-9 -]{1,9}$/i.test(t)) return { postal: t.toUpperCase(), country };
  return null;
}
// A province or state at the end of s (its code, upper case, or its name): { region, country, rest }.
function regionAtEnd(s, country) {
  for (const c of country ? (REGIONS[country] ? [country] : []) : ["CA", "US"]) {
    const code = s.match(/(?:^|\s)([A-Za-z]{2})$/);
    if (code && REGIONS[c][code[1].toUpperCase()] && (code[1] === code[1].toUpperCase() || code[0].trim() === s.trim())) return { region: code[1].toUpperCase(), country: c, rest: s.slice(0, -code[0].length).trim() };
    const f = fold(s).replace(/-/g, " ");
    for (const [name, r] of regionNames(c)) if (f === name || f.endsWith(" " + name)) {
      const words = name.split(" ").length, kept = s.trim().split(/\s+/);
      return { region: r, country: c, rest: kept.slice(0, Math.max(0, kept.length - words)).join(" ") };
    }
  }
  return null;
}
const UNIT = /^(?:suite|ste\.?|unit|apt\.?|apartment|app\.?|appartement|bureau|room|rm\.?|#)\s*[\w-]+$/i;
const INLINE_UNIT = /^(.*\S)\s+((?:suite|ste\.?|unit|apt\.?|apartment|app\.?|bureau|#)\s*[\w-]+)$/i;

// Text typed as an address, read into fields: the fields when it parses cleanly (a street on one
// line, a city, and for Canada and the US a valid province or state and postal code), else
// { ...the fields found, legacy: the text as typed }.
export function fromText(text) {
  const typed = String(text ?? "").trim();
  const parts = typed.split(/\r?\n|,/).map((p) => p.trim()).filter(Boolean);
  const out = {};
  // The country and the postal code, last, in either order.
  let named = false;
  for (let i = 0; i < 2 && parts.length; i++) {
    const last = parts.at(-1);
    const c = !named && countryCode(last);
    if (c) { out.country = c; named = true; parts.pop(); continue; }
    const p = !out.postal && postalOf(last, out.country);
    if (p) { Object.assign(out, p); parts.pop(); continue; }
    break;
  }
  // Then "City Province Postal code" (any of the three), or another country's "Postal code City".
  if (parts.length) {
    let s = parts.at(-1), found = false;
    if (!out.postal) {
      const ca = s.match(/\s+([A-Z]\d[A-Z])\s*(\d[A-Z]\d)$/i), us = s.match(/\s+(\d{5}(?:-\d{4})?)$/);
      const m = ca && (!out.country || out.country === "CA") ? [ca, { postal: `${ca[1]} ${ca[2]}`.toUpperCase(), country: "CA" }] : us && (!out.country || out.country === "US") ? [us, { postal: us[1], country: "US" }] : null;
      if (m) { out.postal = m[1].postal; out.country ??= m[1].country; s = s.slice(0, -m[0][0].length).trim(); found = true; }
    }
    const r = regionAtEnd(s, out.country);
    if (r && (r.rest || found || parts.length > 1)) { out.region = r.region; out.country ??= r.country; s = r.rest; found = true; }
    if (found) { parts.pop(); if (s) out.city = s; }
    else if (out.country && !REGIONS[out.country] && parts.length > 1) {
      const before = s.match(/^(\S*\d\S*)\s+(\D.*)$/), after = s.match(/^(\D.*?)\s+(\S*\d\S*)$/);
      if (before) { out.postal = before[1]; out.city = before[2]; } else if (after) { out.postal = after[2]; out.city = after[1]; } else out.city = s;
      parts.pop();
    }
  }
  if (!out.city && (out.region || out.postal) && parts.length >= 2) out.city = parts.pop();
  // The street: what's left, less a unit (a part of its own, "Suite 4" after the street, or
  // Canada Post's "4-3 Example Dr").
  const at = parts.findIndex((p) => UNIT.test(p));
  if (at >= 0) out.unit = parts.splice(at, 1)[0];
  if (parts.length === 1) {
    let street = parts[0];
    const inline = !out.unit && street.match(INLINE_UNIT);
    if (inline) { street = inline[1].replace(/,$/, ""); out.unit = inline[2]; }
    const dash = !out.unit && out.country === "CA" && street.match(/^([A-Z0-9]{1,6})-(\d+[A-Z]?\s.+)$/i);
    if (dash) { out.unit = dash[1]; street = dash[2]; }
    out.street = street;
  }
  const ordered = Object.fromEntries(FIELDS.filter((k) => out[k]).map((k) => [k, out[k]]));
  const clean = parts.length === 1 && out.street && out.city && out.country && (!REGIONS[out.country] || (out.region && out.postal));
  if (clean) return ordered;
  // Not clean: no street guessed from several lines or without a city, and the text kept.
  if (parts.length !== 1 || !out.city) { delete ordered.street; delete ordered.unit; }
  return { ...ordered, legacy: typed };
}

// --- Checking -----------------------------------------------------------------------------------

// An address as the API takes it: fields (an object), text (parsed by fromText: kept as typed when
// it doesn't parse cleanly), { legacy } as read back (kept as typed), or null/blank (none).
// Returns the fields to store, the text kept as typed, or null. fail(message) throws.
export function checkAddress(v, fail) {
  if (v == null) return null;
  if (typeof v === "string") {
    const typed = v.trim();
    if (!typed) return null;
    if (typed.length > MAX.legacy) fail(`address is too long (at most ${MAX.legacy} characters)`);
    const parsed = fromText(typed);
    if (parsed.legacy) return typed;
    try { return checkAddress(parsed, fail); } catch { return typed; }
  }
  if (typeof v !== "object" || Array.isArray(v)) fail("address must be an object like {street, unit, city, region, postal, country}, or text");
  const extra = Object.keys(v).filter((k) => !FIELDS.includes(k) && k !== "legacy");
  if (extra.length) fail(`unknown field${extra.length > 1 ? "s" : ""} in address: ${extra.join(", ")}`);
  if (v.legacy != null && v.legacy !== "") {
    if (typeof v.legacy !== "string") fail("address legacy must be text");
    return checkAddress(v.legacy, fail);
  }
  const a = {};
  for (const k of FIELDS) {
    if (v[k] == null) continue;
    if (typeof v[k] !== "string") fail(`address ${k} must be text`);
    const s = v[k].trim().replace(/\s+/g, " ");
    if (s.length > MAX[k]) fail(`address ${k === "postal" ? "postal code" : k} is too long (at most ${MAX[k]} characters)`);
    if (s) a[k] = s;
  }
  if (!["street", "unit", "city", "region", "postal"].some((k) => a[k])) return null;
  const country = (a.country || "CA").toUpperCase();
  if (!COUNTRIES.includes(country)) fail("address country must be a 2-letter code like CA, US or FR");
  if (!a.street) fail("address needs a street");
  if (!a.city) fail("address needs a city");
  const out = { street: a.street, ...(a.unit ? { unit: a.unit } : {}), city: a.city };
  if (REGIONS[country]) {
    const region = (a.region || "").toUpperCase();
    const named = !REGIONS[country][region] && regionAtEnd(a.region || "", country);
    const code = REGIONS[country][region] ? region : named && !named.rest ? named.region : null;
    if (!code) fail(country === "CA" ? "address region must be a province or territory code like ON or QC" : "address region must be a state code like NY or CA (or DC)");
    out.region = code;
    const m = (a.postal || "").match(POSTAL[country]);
    if (!m) fail(country === "CA" ? `address postal code must be a Canadian postal code like ${POSTAL_EXAMPLE.CA}` : `address postal code must be a ZIP code like ${POSTAL_EXAMPLE.US}`);
    out.postal = country === "CA" ? `${m[1]} ${m[2]}`.toUpperCase() : m[0];
  } else {
    if (a.region) out.region = a.region;
    if (a.postal) out.postal = a.postal;
  }
  out.country = country;
  return out;
}

// --- Reading back and printing ------------------------------------------------------------------

// An address as the API returns it: its fields; one kept as typed, { ...the fields found, legacy }.
export function addressOf(stored) {
  if (stored == null || stored === "") return undefined;
  if (typeof stored === "string") return fromText(stored);
  return Object.fromEntries(FIELDS.filter((k) => stored[k]).map((k) => [k, stored[k]]));
}
// Its country (fields, or as far as typed text says), or null.
export const countryOf = (stored) => addressOf(stored)?.country ?? null;

// Countries that write the postal code before the city ("28013 Madrid").
const POSTAL_FIRST = new Set("AT BE BG CH CZ DE DK EE ES FI FR GR HR HU IS IT LI LT LU LV MC MX NL NO PL PT RO SE SI SK".split(" "));

// The lines a document prints, in the country's standard order: the street with its unit (Canada:
// "4-3 Example Dr" for a unit number, else "3 Example Dr, Suite 4"), then "City ON K1A 0A1" (Canada),
// "City, ST 12345" (US), "12345 City" or "City Region Postal" elsewhere, then the country's name
// in the document's language when it isn't the other party's (other: its country, when known).
// One kept as typed is printed as typed.
export function addressLines(stored, { other = null, locale = "en-CA" } = {}) {
  const a = addressOf(stored);
  if (!a) return [];
  if (a.legacy) return typedLines(a.legacy);
  const street = !a.unit ? a.street : a.country === "CA" && /^[A-Z0-9]{1,6}$/i.test(a.unit) ? `${a.unit}-${a.street}` : `${a.street}, ${a.unit}`;
  const locality = a.country === "CA" ? [a.city, a.region, a.postal].filter(Boolean).join(" ")
    : a.country === "US" ? `${a.city}, ${[a.region, a.postal].filter(Boolean).join(" ")}`
      : POSTAL_FIRST.has(a.country) ? [[a.postal, a.city].filter(Boolean).join(" "), a.region].filter(Boolean).join(", ")
        : [a.city, a.region, a.postal].filter(Boolean).join(" ");
  const country = other && other !== a.country ? new Intl.DisplayNames([locale], { type: "region" }).of(a.country) : null;
  return [street, locality, country].filter(Boolean);
}
