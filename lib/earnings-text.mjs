// Earnings as text (lib/earnings.mjs computes them): money, hidden amounts and cycle names, for
// the status line. No document code: the plugin's helper imports this.
export const HIDDEN = "••••";
export const moneyText = (n, currency, locale = "en-CA") => {
  if (n == null) return HIDDEN;
  try { return new Intl.NumberFormat(locale, { style: "currency", currency }).format(n); } catch { return `${n.toFixed(2)} ${currency}`; }
};
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const FULL = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const short = (d) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;
// "December", "Week of Dec 7", "Dec 7 to Dec 20"; short: "Dec", "Wk Dec 7", "Dec 7–20".
export function cycleName({ kind, from, to }, { brief = false } = {}) {
  if (kind === "month") return brief ? MONTHS[Number(from.slice(5, 7)) - 1] : FULL[Number(from.slice(5, 7)) - 1];
  if (kind === "week") return brief ? `Wk ${short(from)}` : `Week of ${short(from)}`;
  return brief ? `${short(from)}–${from.slice(5, 7) === to.slice(5, 7) ? Number(to.slice(8, 10)) : short(to)}` : `${short(from)} to ${short(to)}`;
}
