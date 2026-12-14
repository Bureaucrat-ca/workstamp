// GET /api/geo -> { banner }: whether the site asks before loading Google Analytics. Vercel tells
// the function where the visitor is (x-vercel-ip-country, and x-vercel-ip-country-region for a
// province); the page (analytics.js) asks for this once per tab. Asked in the EU and EEA, the UK,
// Switzerland and Québec, and wherever the country is unknown. Runs on Vercel (site/vercel.json
// routes it before the API) and, for tests, in server/dev.mjs.
const ASK = new Set(["AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE", "IS", "LI", "NO", "GB", "CH"]);

export function banner(country, region) {
  const c = (country || "").toUpperCase(), r = (region || "").toUpperCase();
  if (!/^[A-Z]{2}$/.test(c)) return true;
  return ASK.has(c) || (c === "CA" && (r === "QC" || r === ""));
}

export function GET(request) {
  const h = request.headers;
  return new Response(JSON.stringify({ banner: banner(h.get("x-vercel-ip-country"), h.get("x-vercel-ip-country-region")) }), {
    headers: { "Content-Type": "application/json", "Cache-Control": "private, no-store" },
  });
}
