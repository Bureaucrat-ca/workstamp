// The app's Numbers tab: what GET /v1/analytics returns (lib/stats.mjs, the same numbers as the
// work report and the email), as small cards, inline SVG charts and tables. One series per chart,
// in Workstub's green; money per currency, never added across currencies. Every chart has an
// aria-label, a native tooltip on each mark, and a table under "Table". Colours come from CSS
// variables (app.html), so the charts follow the page's light or dark colours.
const SVG = "http://www.w3.org/2000/svg";
const el = (tag, { dataset, ...props } = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); Object.assign(e.dataset, dataset || {}); e.append(...kids.filter((k) => k != null)); return e; };
const svgEl = (tag, attrs = {}, ...kids) => { const e = document.createElementNS(SVG, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); e.append(...kids.filter((k) => k != null)); return e; };
const title = (text) => svgEl("title", {}, text);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const HEAD = ["Client", "Billed", "Recorded", "Earned", "Per recorded hour"];
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const dayLabel = (d) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;
const monthLabel = (m) => `${MONTHS[Number(m.slice(5, 7)) - 1]}${m.slice(5, 7) === "01" ? ` ${m.slice(0, 4)}` : ""}`;
const h = (n) => `${(Math.round(n * 100) / 100).toFixed(2)} h`;
const short = (n) => (Number.isInteger(n) ? String(n) : (Math.round(n * 10) / 10).toString());
const money = (n, cur) => { try { return new Intl.NumberFormat(undefined, { style: "currency", currency: cur }).format(n); } catch { return `${n.toFixed(2)} ${cur}`; } };
const compact = (n, cur) => { try { return new Intl.NumberFormat(undefined, { style: "currency", currency: cur, notation: "compact", maximumFractionDigits: 1 }).format(n); } catch { return short(n); } };
// A clean top for an axis: 1, 2, 2.5 or 5 times a power of ten.
const niceMax = (v) => { if (!(v > 0)) return 1; const p = 10 ** Math.floor(Math.log10(v)); return [1, 2, 2.5, 5, 10].map((k) => k * p).find((x) => x >= v - 1e-9); };

// A bar with a 4px rounded top and a square base.
function barPath(x, y, w, hgt) {
  const r = Math.min(4, w / 2, hgt);
  return `M${x},${y + hgt}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + hgt}Z`;
}

// Columns from a baseline. values: [{ label, value, tip }]; label every `every`th; the largest
// value is written over its column. fmt: an axis and peak label.
function columns(values, { label, width, height = 150, fmt = short, every = 1 }) {
  const top = niceMax(Math.max(0, ...values.map((v) => v.value)));
  const left = Math.max(26, Math.max(...[0, 0.5, 1].map((k) => fmt(top * k).length)) * 6.2 + 8), bottom = 20, plotW = Math.max(60, width - left - 4), plotH = height - bottom - 14, base = 14 + plotH;
  const svg = svgEl("svg", { role: "img", "aria-label": label, width, height, viewBox: `0 0 ${width} ${height}`, class: "chart" });
  for (const k of [0, 0.5, 1]) {
    const y = base - k * plotH;
    svg.append(svgEl("line", { x1: left, x2: left + plotW, y1: y, y2: y, class: k ? "grid" : "axis" }));
    svg.append(svgEl("text", { x: left - 6, y: y + 4, "text-anchor": "end", class: "tick" }, fmt(top * k)));
  }
  const slot = plotW / Math.max(1, values.length), bw = Math.max(1, Math.min(24, slot - 2));
  let peak = -1;
  values.forEach((v, i) => { if (v.value > 0 && (peak < 0 || v.value > values[peak].value)) peak = i; });
  values.forEach((v, i) => {
    const x = left + i * slot + (slot - bw) / 2, bh = (v.value / top) * plotH;
    // The hover target is the whole slot, taller than the mark.
    svg.append(svgEl("rect", { x: left + i * slot, y: 14, width: slot, height: plotH, class: "hit" }, title(v.tip)));
    if (bh > 0) svg.append(svgEl("path", { d: barPath(x, base - bh, bw, bh), class: "bar" }, title(v.tip)));
    if (v.label && i % every === 0) svg.append(svgEl("text", { x: x + bw / 2, y: base + 14, "text-anchor": "middle", class: "tick" }, v.label));
    if (i === peak) svg.append(svgEl("text", { x: Math.min(Math.max(x + bw / 2, left + 14), left + plotW - 14), y: base - bh - 4, "text-anchor": "middle", class: "peak" }, fmt(v.value)));
  });
  return svg;
}

// Horizontal bars, a label over each and its value at the end: [{ label, value, text }].
function hbars(items, { label, width }) {
  const top = Math.max(0, ...items.map((i) => i.value)) || 1, rowH = 36, valueW = 96, plotW = Math.max(40, width - valueW);
  const svg = svgEl("svg", { role: "img", "aria-label": label, width, height: items.length * rowH, viewBox: `0 0 ${width} ${items.length * rowH}`, class: "chart" });
  items.forEach((it, i) => {
    const y = i * rowH, bw = Math.max(0, (it.value / top) * plotW);
    svg.append(svgEl("text", { x: 0, y: y + 12, class: "name" }, it.label));
    const r = Math.min(4, bw / 2); // the end rounded, the baseline square
    if (bw > 0) svg.append(svgEl("path", { d: `M0,${y + 17}H${bw - r}Q${bw},${y + 17} ${bw},${y + 17 + r}V${y + 29 - r}Q${bw},${y + 29} ${bw - r},${y + 29}H0Z`, class: "bar" }, title(`${it.label}: ${it.text}`)));
    svg.append(svgEl("text", { x: bw + 6, y: y + 27, class: "peak" }, it.text));
  });
  return svg;
}

const table = (head, rows) => el("details", { className: "tv" }, el("summary", { textContent: "Table" }),
  el("div", { className: "scroll" }, el("table", {}, el("thead", {}, el("tr", {}, ...head.map((t, i) => el("th", { className: i ? "n" : "", textContent: t })))),
    el("tbody", {}, ...rows.map((r) => el("tr", {}, ...r.map((t, i) => el("td", { className: i ? "n" : "", textContent: t }))))))));
const figure = (name, chart, tbl, note) => el("figure", { className: "fig" }, el("figcaption", { textContent: name }), chart, note ? el("p", { className: "small muted", textContent: note }) : null, tbl);
const tile = (label, value, note) => el("div", { className: "tile" }, el("span", { textContent: label }), el("b", { textContent: value }), note ? el("small", { textContent: note }) : null);
const CYCLE = { week: "This week", "2weeks": "These two weeks", month: "This month", off: "This month" };

// This billing cycle, per client: hours, earnings so far, where it will end at this pace.
export function cycleCards(box, data, width) {
  box.replaceChildren(...data.cycle.map((c) => {
    const cols = Math.max(1, Math.floor((width + 12) / (340 + 12))), w = Math.floor((width - 12 * (cols - 1)) / cols) - 30; // .cards' grid, less the padding
    const earned = data.hidden ? "••••" : c.amount == null ? null : money(c.amount, c.currency);
    return el("div", { className: "card" },
      el("div", { className: "head" }, el("b", { textContent: c.client }), el("span", { className: "muted", textContent: `${CYCLE[c.kind] || "This cycle"} · ${dayLabel(c.from)} to ${dayLabel(c.to)}` })),
      el("div", { className: "tiles" },
        tile("Hours", h(c.hours)),
        earned ? tile("Earned so far", earned) : null,
        tile("By the end", earned && !data.hidden ? money(c.projected, c.currency) : h(c.projectedHours), "at this pace"),
        tile("Per day worked", h(c.avgPerDay), `${c.daysWorked} ${c.daysWorked === 1 ? "day" : "days"} worked`)),
      columns(c.byDay.map((d) => ({ value: d.hours, label: dayLabel(d.date), tip: `${dayLabel(d.date)}: ${h(d.hours)}` })), { label: `${c.client}, hours per day this cycle: ${h(c.hours)} over ${c.daysWorked} days worked`, width: w, height: 120, every: Math.ceil(c.byDay.length / 6) }),
      table(["Day", "Hours"], c.byDay.map((d) => [dayLabel(d.date), h(d.hours)])));
  }));
}

// The dates: totals, per month, per client, per weekday.
export function overall(box, clientsBox, data, width) {
  const w = Math.min(width, 990) - 30; // a figure's width, less its padding
  const share = data.billedShare == null ? "—" : `${Math.round(data.billedShare * 100)}%`;
  const parts = [el("div", { className: "tiles" },
    tile("Hours billed", h(data.hours)), tile("Recorded", h(data.recorded)), tile("Billed vs recorded", share), tile("Days worked", String(data.daysWorked), `${h(data.avgPerDay)} per day`),
    ...(data.hidden ? [] : data.currencies.map((c) => tile(`Earned, ${c.currency}`, money(c.amount ?? 0, c.currency)))))];
  const every = Math.ceil(data.months.length / 6);
  parts.push(figure("Hours per month", columns(data.months.map((m) => ({ value: m.hours, label: monthLabel(m.month), tip: `${monthLabel(m.month)} ${m.month.slice(0, 4)}: ${h(m.hours)}` })), { label: `Hours billed per month, ${data.from} to ${data.to}`, width: w, every }),
    table(["Month", "Billed", "Recorded"], data.months.map((m) => [m.month, h(m.hours), h(m.recorded)]))));
  if (!data.hidden) for (const { currency } of data.currencies) {
    const amount = (m) => m.amounts?.[currency] ?? 0;
    parts.push(figure(`Earnings per month, ${currency}`, columns(data.months.map((m) => ({ value: amount(m), label: monthLabel(m.month), tip: `${monthLabel(m.month)} ${m.month.slice(0, 4)}: ${money(amount(m), currency)}` })), { label: `Earnings per month in ${currency}, ${data.from} to ${data.to}`, width: w, every, fmt: (n) => compact(n, currency) }),
      table(["Month", currency], data.months.map((m) => [m.month, money(amount(m), currency)]))));
  }
  parts.push(figure("Busiest weekdays", columns(data.byWeekday.map((v, i) => ({ value: v, label: WEEKDAYS[i], tip: `${WEEKDAYS[i]}: ${h(v)}` })), { label: "Hours billed by day of the week", width: Math.min(w, 420) }),
    table(["Weekday", "Hours"], data.byWeekday.map((v, i) => [WEEKDAYS[i], h(v)]))));
  box.replaceChildren(...parts);

  // Per client: income (per currency), effective earnings per recorded hour, billed share.
  const groups = data.hidden ? [] : data.currencies.map(({ currency }) => {
    const list = data.clients.filter((c) => c.currency === currency && c.amount != null).sort((a, b) => b.amount - a.amount);
    return figure(`Income by client, ${currency}`, hbars(list.map((c) => ({ label: c.client, value: c.amount, text: money(c.amount, currency) })), { label: `Income by client in ${currency}, ${data.from} to ${data.to}`, width: Math.min(w, 520) }));
  });
  const rows = data.clients.map((c) => [c.client, h(c.hours), h(c.recorded), data.hidden ? "••••" : c.amount == null ? "—" : money(c.amount, c.currency), data.hidden ? "••••" : c.effectiveRate == null ? "—" : money(c.effectiveRate, c.currency)]);
  clientsBox.replaceChildren(...groups,
    // One block per client on a phone (table.rows-t in site.css), each number named.
    el("div", { className: "box" }, el("table", { className: "rows-t" }, el("thead", {}, el("tr", {}, ...HEAD.map((t, i) => el("th", { className: i ? "n" : "", textContent: t })))),
      el("tbody", {}, ...rows.map((r) => el("tr", {}, ...r.map((t, i) => i ? el("td", { className: "n", textContent: t, dataset: { label: HEAD[i] } }) : el("td", { className: "c-first c-wide" }, el("b", { textContent: t })))))))));
}
