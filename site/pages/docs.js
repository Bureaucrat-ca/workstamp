// docs.html's script (a file of its own: the site's Content-Security-Policy allows no inline scripts).
document.addEventListener("DOMContentLoaded", () => {
  // Copy buttons on code blocks, and a link on each heading.
  for (const pre of document.querySelectorAll(".doc pre")) {
    const box = Object.assign(document.createElement("div"), { className: "pre" });
    pre.replaceWith(box); box.append(pre);
    const b = Object.assign(document.createElement("button"), { type: "button", className: "copy", innerHTML: '<svg class="i cp" viewBox="0 0 24 24" aria-hidden="true"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg><svg class="i ok" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>' });
    b.setAttribute("aria-label", "Copy");
    if (/install|plugin/.test(pre.textContent)) b.dataset.copy = "install";
    box.append(b);
  }
  for (const h of document.querySelectorAll(".doc h2[id]")) h.append(Object.assign(document.createElement("a"), { className: "anchor", href: "#" + h.id, textContent: "#", ariaLabel: "Link to " + h.textContent }));
  // Find a command: filters the table as you type.
  const q = document.getElementById("cmd-q"), rows = [...document.querySelectorAll("#cmd-table tr")].slice(1), n = document.getElementById("cmd-n");
  q.parentElement.hidden = false;
  q.addEventListener("input", () => {
    const words = q.value.toLowerCase().split(/\s+/).filter(Boolean);
    let shown = 0;
    for (const r of rows) { const hit = words.every((w) => r.textContent.toLowerCase().includes(w)); r.classList.toggle("miss", !hit); shown += hit; }
    n.textContent = words.length ? (shown ? `${shown} of ${rows.length} commands` : "No command matches. Try another word.") : "";
  });
  // The contents link for the section being read.
  const links = new Map([...document.querySelectorAll(".side a")].map((a) => [a.getAttribute("href").slice(1), a]));
  const seen = new Set();
  const io = new IntersectionObserver((es) => {
    for (const e of es) e.isIntersecting ? seen.add(e.target.id) : seen.delete(e.target.id);
    const first = [...links.keys()].find((id) => seen.has(id));
    if (first) for (const [id, a] of links) id === first ? a.setAttribute("aria-current", "true") : a.removeAttribute("aria-current");
  }, { rootMargin: "0px 0px -70% 0px" });
  for (const id of links.keys()) { const h = document.getElementById(id); if (h) io.observe(h); }
  for (const a of document.querySelectorAll(".contents a")) a.addEventListener("click", () => a.closest("details").open = false);
});
