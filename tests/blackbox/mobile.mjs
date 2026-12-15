// What a phone user would trip over on a page, measured in the page (tests/blackbox/mobile.test.mjs):
// - the page scrolls sideways, a visible element sticks out of the screen or is cut off by its box
//   (one inside a box that scrolls, like a code block, is that box's business), or a control runs
//   out of its box over what's beside it;
// - a standalone button or link in the content under 40 px tall (a link inside a sentence is text);
// - a field under 16 px, which iOS zooms into when it's tapped;
// - a stacked docs table (table.stack) that isn't name -> description pairs: on a phone its headings
//   go, so each row must read as a name (a short phrase, or code) and what it is: two cells, both filled;
// - an open dialog taller than the screen;
// - the end of the content hidden under the app's fixed tab bar.
export const mobileProblems = (p) => p.evaluate(() => {
  const out = [];
  const name = (e) => `${e.tagName.toLowerCase()}${e.id ? "#" + e.id : ""}${typeof e.className === "string" && e.className ? "." + e.className.trim().split(/\s+/).join(".") : ""} "${(e.textContent || e.value || e.getAttribute("aria-label") || "").trim().replace(/\s+/g, " ").slice(0, 40)}"`;
  const shown = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden" && !e.closest(".vh, .trap, .skip, [aria-hidden=true]"); };
  // Inside a box that scrolls sideways (a code block, a wide table): that box's business. A box that
  // clips (overflow hidden) cuts what sticks out of it off: that is reported.
  const scroller = (e) => { for (let a = e.parentElement; a && a !== document.body; a = a.parentElement) if (/auto|scroll/.test(getComputedStyle(a).overflowX)) return true; return false; };
  const clipper = (e) => { for (let a = e.parentElement; a && a !== document.body; a = a.parentElement) if (/hidden|clip/.test(getComputedStyle(a).overflowX)) return a; return null; };
  const sideways = document.documentElement.scrollWidth - innerWidth;
  if (sideways > 0) out.push(`the page scrolls sideways by ${sideways}px`);
  for (const e of document.querySelectorAll("body *")) {
    if (!shown(e) || scroller(e)) continue;
    const r = e.getBoundingClientRect(), box = clipper(e)?.getBoundingClientRect();
    if (box && box.width <= 1) continue; // read out, not shown (a phone table's headings)
    if (box && (r.left < box.left - 0.5 || r.right > box.right + 0.5)) out.push(`cut off by its box: ${name(e)}`);
    else if (!box && (r.left < -0.5 || r.right > innerWidth + 0.5)) out.push(`off the screen: ${name(e)}`);
  }
  // A control wider than the box it sits in runs over what's beside it (a checkbox over a date).
  for (const e of document.querySelectorAll("input, select, textarea, button, a.btn")) {
    const box = e.parentElement;
    if (!shown(e) || !box || box === document.body || /hidden|clip|auto|scroll/.test(getComputedStyle(box).overflowX)) continue;
    const r = e.getBoundingClientRect(), b = box.getBoundingClientRect();
    if (b.width > 1 && (r.left < b.left - 0.5 || r.right > b.right + 0.5)) out.push(`sticks out of its box: ${name(e)}`);
  }
  // Standalone controls: a button, or a link that isn't part of a run of text.
  const inText = (e) => {
    if (getComputedStyle(e).display !== "inline") return false;
    const block = e.parentElement;
    const own = [...block.childNodes].filter((n) => n !== e && !(n.nodeType === 1 && n.matches?.(".vh"))).map((n) => n.textContent).join("");
    return /\S/.test(own);
  };
  const content = document.querySelector("main") || document.body;
  for (const e of content.querySelectorAll("button, a[href], summary, [role=button]")) {
    if (!shown(e) || e.closest("dialog:not([open])") || inText(e)) continue;
    const h = e.getBoundingClientRect().height;
    if (h < 39.5) out.push(`tap target ${Math.round(h)}px tall: ${name(e)}`);
  }
  for (const e of document.querySelectorAll("input, select, textarea")) {
    if (!shown(e) || /^(checkbox|radio|hidden|file|range|color)$/.test(e.type)) continue;
    const f = parseFloat(getComputedStyle(e).fontSize);
    if (f < 16) out.push(`field at ${f}px (iOS zooms in): ${name(e)}`);
  }
  for (const t of document.querySelectorAll("table.stack")) {
    for (const tr of t.rows) {
      const cells = [...tr.cells];
      const head = cells.every((c) => c.tagName === "TH");
      if (cells.length !== 2) out.push(`stacked table row of ${cells.length} cells: ${name(tr)}`);
      else if (!head && (!cells[0].textContent.trim() || !cells[1].textContent.trim())) out.push(`stacked table row with an empty cell: ${name(tr)}`);
      else if (!head && cells[0].textContent.trim().length > 60 && !cells[0].querySelector("code")) out.push(`stacked table row whose first cell isn't a name: ${name(tr)}`);
    }
  }
  for (const d of document.querySelectorAll("dialog[open]")) if (d.getBoundingClientRect().height > innerHeight) out.push(`dialog taller than the screen: ${name(d)}`);
  const bar = document.querySelector(".tabbar");
  if (bar && shown(bar) && getComputedStyle(bar).position === "fixed") {
    const kids = [...content.querySelectorAll(":scope > *, [data-view]:not([hidden]) > *")].filter(shown);
    const end = Math.max(...kids.map((k) => k.getBoundingClientRect().bottom + scrollY));
    const room = document.documentElement.scrollHeight - end;
    if (room < bar.getBoundingClientRect().height) out.push(`the end of the content is under the tab bar (${Math.round(room)}px of ${Math.round(bar.getBoundingClientRect().height)}px clear)`);
  }
  return out;
});
