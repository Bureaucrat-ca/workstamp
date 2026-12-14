// The docs pages' script (a file of its own: the site's Content-Security-Policy allows no inline
// scripts). The pages work without it: the old one-page anchors land on their topic's card, code
// can be selected by hand and the phone menu is a plain <details>.

// The old one-page docs' anchors (/docs#statusline …) go on to their topic's page. Kept in step
// with OLD_ANCHORS in scripts/docs-site.mjs (tests/blackbox/docs.test.mjs follows each one).
const OLD = {
  install: "/docs/install", ask: "/docs/first-session#ask", clients: "/docs/clients", free: "/docs/account#plans",
  mcp: "/docs/mcp-api#mcp", api: "/docs/mcp-api#api", helper: "/docs/cli", statusline: "/docs/status-line",
  documents: "/docs/documents", hours: "/docs/recording#hours", recorded: "/docs/recording#recorded",
  verify: "/docs/integrity", sync: "/docs/sync", data: "/docs/account#data",
};
const moved = /^\/docs(\.html)?\/?$/.test(location.pathname) && OLD[location.hash.slice(1)];
if (moved) location.replace(moved);

document.addEventListener("DOMContentLoaded", () => {
  // Copy buttons on code blocks, and a link on each heading.
  for (const pre of document.querySelectorAll(".doc pre")) {
    const box = Object.assign(document.createElement("div"), { className: "pre" });
    pre.replaceWith(box); box.append(pre);
    const b = Object.assign(document.createElement("button"), { type: "button", className: "copy", innerHTML: '<svg class="i cp" viewBox="0 0 24 24" aria-hidden="true"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg><svg class="i ok" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>' });
    b.setAttribute("aria-label", "Copy");
    if (/plugin (marketplace|install|add)/.test(pre.textContent)) b.dataset.copy = "install";
    box.append(b);
  }
  for (const h of document.querySelectorAll(".doc h2[id]")) h.append(Object.assign(document.createElement("a"), { className: "anchor", href: "#" + h.id, textContent: "#", ariaLabel: "Link to " + h.textContent }));
  // Find a command (the CLI page): filters the table as you type.
  const q = document.getElementById("cmd-q");
  if (q) {
    const rows = [...document.querySelectorAll("#cmd-table tr")].slice(1), n = document.getElementById("cmd-n");
    q.parentElement.hidden = false;
    q.addEventListener("input", () => {
      const words = q.value.toLowerCase().split(/\s+/).filter(Boolean);
      let shown = 0;
      for (const r of rows) { const hit = words.every((w) => r.textContent.toLowerCase().includes(w)); r.classList.toggle("miss", !hit); shown += hit; }
      n.textContent = words.length ? (shown ? `${shown} of ${rows.length} commands` : "No command matches. Try another word.") : "";
    });
  }
  // The phone menu closes once a link in it is followed (a link to this same page included).
  for (const a of document.querySelectorAll(".docs-menu a")) a.addEventListener("click", () => (a.closest("details").open = false));
});
