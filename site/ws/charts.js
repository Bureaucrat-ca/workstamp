// Charts for the app, drawn as inline SVG: columns (one series, or two stacked: recorded work and
// work added by hand), horizontal bars and a ring of shares. Every chart has an aria-label, a native tooltip on each
// mark (the hover target is the whole slot), and a table under "Table". Colours come from CSS
// variables (app.html), so the charts follow the light or dark theme. Sizes are in CSS pixels of
// the box they are drawn for; a resize draws them again (never scaled text).
import { hoursShort } from "/ws/format.js";

const SVG = "http://www.w3.org/2000/svg";
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter((k) => k != null)); return e; };
const svgEl = (tag, attrs = {}, ...kids) => { const e = document.createElementNS(SVG, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); e.append(...kids.filter((k) => k != null)); return e; };
const title = (text) => svgEl("title", {}, text);
const finite = (n) => (Number.isFinite(n) ? n : 0);

// A clean top for an axis: 1, 2, 2.5 or 5 times a power of ten.
export const niceMax = (v) => { if (!(v > 0) || !Number.isFinite(v)) return 1; const p = 10 ** Math.floor(Math.log10(v)); return [1, 2, 2.5, 5, 10].map((k) => k * p).find((x) => x >= v - 1e-9); };
const textW = (s) => String(s).length * 7; // 11px figures and capitals, a little generous

// A bar with a rounded top (r) and a square base.
function barPath(x, y, w, h, r = 4) {
  r = Math.max(0, Math.min(r, w / 2, h));
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

// Columns from a baseline. values: [{ label, parts: [n, n?], tip, kinds?, href? }] (parts stacked
// from the baseline: classes bar, bar2; or, with kinds, each part's own { cls, client, tip }, as
// for a client's colour; href: the column is a link, named by its tip); labels every `every`th;
// fmt writes the axis and the peak; current: the index of today's column, its label marked.
export function columns(values, { label, width, height = 150, fmt = hoursShort, every = 1, peak = true, current = -1 }) {
  width = Math.max(120, Math.floor(width));
  const totals = values.map((v) => v.parts.reduce((a, b) => a + finite(b), 0));
  const top = niceMax(Math.max(0, ...totals));
  const left = Math.ceil(Math.max(20, ...[0, 0.5, 1].map((k) => textW(fmt(top * k)))) + 8), bottom = 20, upper = 16;
  const plotW = Math.max(40, width - left - 4), plotH = height - bottom - upper, base = upper + plotH;
  const svg = svgEl("svg", { role: "img", "aria-label": label, width, height, viewBox: `0 0 ${width} ${height}`, class: "chart" });
  for (const k of [0, 0.5, 1]) {
    const y = base - k * plotH;
    svg.append(svgEl("line", { x1: left, x2: left + plotW, y1: y, y2: y, class: k ? "grid" : "axis" }));
    svg.append(svgEl("text", { x: left - 6, y: y + 4, "text-anchor": "end", class: "tick" }, fmt(top * k)));
  }
  const slot = plotW / Math.max(1, values.length), bw = Math.max(1, Math.min(24, slot - (slot > 6 ? 2 : 1)));
  let best = -1;
  totals.forEach((t, i) => { if (t > 0 && (best < 0 || t > totals[best])) best = i; });
  values.forEach((v, i) => {
    const x = left + i * slot + (slot - bw) / 2;
    const g = svgEl("g", {}, title(v.tip));
    g.append(svgEl("rect", { x: left + i * slot, y: upper, width: slot, height: plotH, class: "hit" }));
    let y = base;
    const parts = v.parts.map(finite), last = parts.reduce((a, p, j) => (p > 0 ? j : a), -1);
    parts.forEach((p, j) => {
      if (!(p > 0)) return;
      const h = (p / top) * plotH, gap = j > 0 && h > 3 ? 2 : 0; // a 2px surface gap between stacked parts
      const k = v.kinds?.[j];
      g.append(svgEl("path", { d: barPath(x, y - h + gap, bw, h - gap, j === last ? 4 : 0), class: k ? `bar ${k.cls}` : j ? "bar2" : "bar", ...(k?.client ? { "data-client": k.client } : {}) }, k?.tip ? title(k.tip) : null));
      y -= h;
    });
    svg.append(v.href ? svgEl("a", { href: v.href, class: "go" }, g) : g);
    if (v.label && i % every === 0) {
      const cx = Math.min(Math.max(x + bw / 2, left + textW(v.label) / 2), left + plotW - textW(v.label) / 2);
      svg.append(svgEl("text", { x: cx, y: base + 14, "text-anchor": "middle", class: i === current ? "tick now" : "tick" }, v.label));
    }
    if (peak && i === best) {
      const t = fmt(totals[i]);
      svg.append(svgEl("text", { x: Math.min(Math.max(x + bw / 2, left + textW(t) / 2), left + plotW - textW(t) / 2), y: Math.max(11, y - 4), "text-anchor": "middle", class: "peak" }, t));
    }
  });
  return svg;
}

// A client's colour: its place among every client by name (k1 to k4, in the order the palette was
// checked in for colour blindness), the same in every chart and never by rank; past four, k0
// (grey), never a made-up hue.
export const CLIENT_COLOURS = 4;
export const clientColour = (name, order) => { const i = order.indexOf(name); return i >= 0 && i < CLIENT_COLOURS ? `k${i + 1}` : "k0"; };

// A ring of shares: [{ label, value, cls, tip }], largest first as given, from twelve o'clock,
// a 2px surface gap between slices.
export function donut(items, { label, size = 160 }) {
  const total = items.reduce((a, i) => a + finite(i.value), 0) || 1, c = size / 2, R = c - 2, r = R * 0.6;
  const svg = svgEl("svg", { role: "img", "aria-label": label, width: size, height: size, viewBox: `0 0 ${size} ${size}`, class: "chart donut" });
  const at = (f, rad) => [c + rad * Math.sin(f * 2 * Math.PI), c - rad * Math.cos(f * 2 * Math.PI)];
  let from = 0;
  for (const it of items) {
    const share = finite(it.value) / total;
    if (!(share > 0)) continue;
    const to = Math.min(from + share, 0.99999), big = to - from > 0.5 ? 1 : 0;
    const [x1, y1] = at(from, R), [x2, y2] = at(to, R), [x3, y3] = at(to, r), [x4, y4] = at(from, r);
    svg.append(svgEl("path", { d: `M${x1},${y1}A${R},${R} 0 ${big} 1 ${x2},${y2}L${x3},${y3}A${r},${r} 0 ${big} 0 ${x4},${y4}Z`, class: `slice ${it.cls || ""}`.trim(), ...(it.client ? { "data-client": it.client } : {}) }, title(it.tip)));
    from += share;
  }
  return svg;
}

// Whole percentages that add up to 100 (the largest remainders get the rounding).
export function percents(values) {
  const total = values.reduce((a, v) => a + finite(v), 0);
  if (!(total > 0)) return values.map(() => 0);
  const raw = values.map((v) => (finite(v) / total) * 100), out = raw.map(Math.floor);
  let left = 100 - out.reduce((a, b) => a + b, 0);
  for (const i of raw.map((v, i) => [v - Math.floor(v), i]).sort((a, b) => b[0] - a[0]).map(([, i]) => i)) { if (left-- <= 0) break; out[i]++; }
  return out;
}

// Horizontal bars, a label over each and its value after it: [{ label, value, text, cls?, client? }].
export function hbars(items, { label, width }) {
  width = Math.max(160, Math.floor(width));
  const top = Math.max(0, ...items.map((i) => finite(i.value))) || 1, rowH = 38;
  const valueW = Math.max(60, ...items.map((i) => textW(i.text) + 8)), plotW = Math.max(30, width - valueW);
  const svg = svgEl("svg", { role: "img", "aria-label": label, width, height: items.length * rowH, viewBox: `0 0 ${width} ${items.length * rowH}`, class: "chart" });
  const maxChars = Math.max(8, Math.floor(width / 8));
  items.forEach((it, i) => {
    const y = i * rowH, bw = Math.max(0, (finite(it.value) / top) * plotW);
    const name = it.label.length > maxChars ? it.label.slice(0, maxChars - 1) + "…" : it.label;
    svg.append(svgEl("text", { x: 0, y: y + 12, class: "name" }, name, title(it.label)));
    const r = Math.min(4, bw / 2);
    if (bw > 0) svg.append(svgEl("path", { d: `M0,${y + 18}H${bw - r}Q${bw},${y + 18} ${bw},${y + 18 + r}V${y + 30 - r}Q${bw},${y + 30} ${bw - r},${y + 30}H0Z`, class: `bar ${it.cls || ""}`.trim(), ...(it.client ? { "data-client": it.client } : {}) }, title(`${it.label}: ${it.text}`)));
    svg.append(svgEl("text", { x: bw + 6, y: y + 28, class: "peak" }, it.text));
  });
  return svg;
}

// A legend for two series: what each colour is, in words.
export const legend = (items) => el("ul", { className: "legend" }, ...items.map(([cls, text]) => el("li", {}, el("span", { className: `key ${cls}` }), text)));
export const table = (head, rows) => el("details", { className: "tv" }, el("summary", { textContent: "Table" }),
  el("div", { className: "scroll" }, el("table", {}, el("thead", {}, el("tr", {}, ...head.map((t, i) => el("th", { className: i ? "n" : "", textContent: t })))),
    el("tbody", {}, ...rows.map((r) => el("tr", {}, ...r.map((t, i) => el("td", { className: i ? "n" : "", textContent: t }))))))));
