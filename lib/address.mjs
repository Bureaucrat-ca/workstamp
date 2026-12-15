// An address as documents print it: a postal address on its own lines. What is stored never
// changes. Typed on several lines (the forms' textarea), it is kept as typed. Typed on one line
// with commas, it is split: the street (with any unit), then "City, Province Postal code"
// (Canadian and US style: "Ottawa, ON K1A 0A1", "Springfield, IL 62701"), then a country.
const REGION = /^[A-Z]{2}$/; // ON, QC, IL
const POSTAL = /^(?:[A-Z]\d[A-Z] ?\d[A-Z]\d|\d{5}(?:-\d{4})?)$/i; // K1A 0A1, 62701, 62701-1234
const hasDigit = (s) => /\d/.test(s);
const isCountry = (s) => /^[\p{L} .'’-]+$/u.test(s) && !REGION.test(s);

export function addressLines(address) {
  const text = String(address ?? "").trim();
  if (!text) return [];
  if (/[\r\n]/.test(text)) return text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const parts = text.split(",").map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) return [text];
  // A country last, after a postal code: its own line.
  const country = parts.length >= 3 && isCountry(parts.at(-1)) && hasDigit(parts.at(-2)) ? parts.pop() : null;
  // "ON, K1A 0A1": the province and its postal code together.
  if (parts.length >= 2 && POSTAL.test(parts.at(-1)) && REGION.test(parts.at(-2))) parts.push(`${parts.splice(-2, 2).join(" ")}`);
  const last = parts.at(-1);
  // "ON K1A 0A1" or "ON" after the city: "City, ON K1A 0A1"; "28013 Madrid": the city line itself.
  const withCity = /^[A-Z]{2}(?: |$)/.test(last) && parts.length >= 2;
  const locality = withCity ? `${parts.at(-2)}, ${last}` : last;
  const street = parts.slice(0, withCity ? -2 : -1).join(", ");
  return [street, locality, country].filter(Boolean);
}
