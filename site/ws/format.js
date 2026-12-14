// How the app writes numbers, money, hours and dates: one locale for all of them, so an English
// page never mixes in a French or German formatter. The app's words are English, so the locale is
// the browser's first English one (en-IN, en-GB, en-US...: their own grouping and date order),
// else en-CA. Anything that isn't a finite number is written as a dash, never NaN or Infinity.
// Pure: no page needed (tests/format.test.mjs).

export function uiLocale(languages = []) {
  const en = languages.find((l) => /^en(-|$)/i.test(l || ""));
  try { return (en && Intl.NumberFormat.supportedLocalesOf([en])[0]) || "en-CA"; } catch { return "en-CA"; }
}
const nav = globalThis.navigator;
export const LOCALE = uiLocale(nav?.languages?.length ? [...nav.languages] : [nav?.language]);

export const DASH = "—";
const finite = (n) => typeof n === "number" && Number.isFinite(n);
const cache = new Map();
const nf = (opts) => { const k = JSON.stringify(opts); if (!cache.has(k)) cache.set(k, new Intl.NumberFormat(LOCALE, opts)); return cache.get(k); };
const currencyFmt = (cur, opts = {}) => { try { return nf({ style: "currency", currency: cur, currencyDisplay: "narrowSymbol", ...opts }); } catch { return null; } };

// The app's two conventions, used on every screen:
//   money   symbol, amount, code: "$1,234.50 CAD", "€90.00 EUR", "¥30,000 JPY". The code always,
//           so $ never leaves CAD and USD to guess.
//   time    decimal hours, two places: "1.25 h", "0.13 h". The invoice's quantity, the rate's
//           unit; recorded time is written the same way.
export function money(n, cur) {
  if (!finite(n)) return DASH;
  const f = currencyFmt(cur);
  const s = f ? f.format(n) : nf({ minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
  return s.includes(cur) ? s : `${s} ${cur}`;
}
// The same amount in two parts, for a figure that sets the code smaller: ["$1,234.50", "CAD"].
export function moneyParts(n, cur) {
  const s = money(n, cur);
  return s.endsWith(` ${cur}`) ? [s.slice(0, -cur.length - 1), cur] : [s, ""];
}
// $1.2K, for a chart's axis only.
export function moneyShort(n, cur) {
  if (!finite(n)) return DASH;
  const f = currencyFmt(cur, { notation: "compact", maximumFractionDigits: 1, minimumFractionDigits: 0 });
  return f ? f.format(n) : number(n);
}
export const number = (n, digits = 0) => (finite(n) ? nf({ minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n) : DASH);
export const hours = (h) => (finite(h) ? `${number(h, 2)} h` : DASH);
// An axis tick: "2.5".
export const hoursShort = (h) => (finite(h) ? nf({ maximumFractionDigits: 2 }).format(h) : DASH);

// --- Dates (days are YYYY-MM-DD, read at local noon) ---
const asDate = (d) => new Date(`${d.slice(0, 10)}T12:00:00`);
const dateFmt = (opts) => { const k = "d" + JSON.stringify(opts); if (!cache.has(k)) cache.set(k, new Intl.DateTimeFormat(LOCALE, opts)); return cache.get(k); };
// "Dec 10"; the year too when it isn't this one.
export const day = (d, now = new Date()) => (d ? dateFmt({ month: "short", day: "numeric", ...(d.slice(0, 4) !== String(now.getFullYear()) ? { year: "numeric" } : {}) }).format(asDate(d)) : "");
export const dayLong = (d) => (d ? dateFmt({ dateStyle: "medium" }).format(new Date(d)) : "");
export const time = (t) => (t ? dateFmt({ hour: "2-digit", minute: "2-digit" }).format(new Date(t)) : "");
export const monthName = (d) => dateFmt({ month: "long" }).format(asDate(d));
// "Dec", "Jan 2027" (the year on January and on the first month shown).
export const monthShort = (m, withYear = false) => dateFmt({ month: "short", ...(withYear ? { year: "numeric" } : {}) }).format(asDate(`${m}-01`));
export const weekdays = () => [1, 2, 3, 4, 5, 6, 7].map((i) => dateFmt({ weekday: "short" }).format(asDate(`2024-01-0${i}`))); // Monday first
// A range of days, short: "Dec 1–31", "Nov 16 – Dec 2".
export function span(from, to, now = new Date()) {
  if (!from || !to) return "";
  if (from === to) return day(from, now);
  try { return dateFmt({ month: "short", day: "numeric", ...(from.slice(0, 4) !== String(now.getFullYear()) || to.slice(0, 4) !== String(now.getFullYear()) ? { year: "numeric" } : {}) }).formatRange(asDate(from), asDate(to)); } catch { return `${day(from, now)} – ${day(to, now)}`; }
}
// The cycle with when it ends: "December · ends Dec 31", "Week of Dec 7 · ends Dec 13",
// "Dec 7–20 · two weeks"; ended instead of ends for a cycle that is over.
export const cycleLine = (c, over = false, now = new Date()) => (c.kind === "2weeks" ? `${span(c.from, c.to, now)} · two weeks` : `${cycleName(c, now)} · ${over ? "ended" : "ends"} ${day(c.to, now)}`);
// A billing cycle as people say it: "December", "Week of Dec 7", "Dec 1–14".
export const cycleName = ({ kind, from, to }, now = new Date()) => (kind === "month" || kind === "off" ? monthName(from) : kind === "week" ? `Week of ${day(from, now)}` : span(from, to, now));
