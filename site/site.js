// Shared behaviour for the site's pages: tabs, copy buttons, menus and the signed-in header.
// Everything works without it: every tab panel shows, commands can be selected by hand, and the
// menu opens and closes as a plain <details>.
{
  document.documentElement.classList.add("js");

  // Tabs (WAI-ARIA tabs pattern): click, arrow keys, Home and End. A tablist's panels are the
  // ones its tabs control.
  for (const list of document.querySelectorAll("[role=tablist]")) {
    const tabs = [...list.querySelectorAll("[role=tab]")];
    const pick = (t, focus) => {
      for (const x of tabs) {
        const on = x === t;
        x.setAttribute("aria-selected", on);
        x.tabIndex = on ? 0 : -1;
        document.getElementById(x.getAttribute("aria-controls")).hidden = !on;
      }
      if (focus) t.focus();
      list.dispatchEvent(new CustomEvent("tabchange", { detail: t }));
    };
    for (const t of tabs) {
      t.addEventListener("click", () => pick(t));
      t.addEventListener("keydown", (e) => {
        const i = tabs.indexOf(t);
        const n = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
        if (n === undefined) return;
        e.preventDefault();
        pick(tabs[(n + tabs.length) % tabs.length], true);
      });
    }
    pick(tabs.find((t) => t.getAttribute("aria-selected") === "true") || tabs[0]);
  }

  // Copy buttons: copy the command next to them, say so, and count install commands (no text
  // beyond the command's first two words, never anything typed by the visitor).
  const live = Object.assign(document.createElement("p"), { className: "vh" });
  live.setAttribute("aria-live", "polite");
  document.body.append(live);
  document.addEventListener("click", async (e) => {
    const b = e.target.closest(".copy");
    if (!b) return;
    const code = b.parentElement.querySelector("code");
    const text = code.textContent;
    if (b.dataset.copy === "install") window.wsTrack?.("install_click", { how: "copy", command: text.split(" ").slice(0, 2).join(" "), agent: b.closest("[data-agent]")?.dataset.agent });
    try { await navigator.clipboard.writeText(text); live.textContent = "Copied to the clipboard."; }
    catch { const r = document.createRange(); r.selectNodeContents(code); getSelection().removeAllRanges(); getSelection().addRange(r); live.textContent = "Selected. Press Ctrl+C or Command+C to copy."; }
    b.classList.add("done");
    clearTimeout(b.t);
    b.t = setTimeout(() => { b.classList.remove("done"); live.textContent = ""; }, 2000);
  });

  // Menus (the header's, the app's account menu) close on Escape and on a click elsewhere.
  const menus = [...document.querySelectorAll("details.more, details.usermenu")];
  document.addEventListener("click", (e) => { for (const m of menus) if (m.open && !m.contains(e.target)) m.open = false; });
  for (const m of menus) m.addEventListener("keydown", (e) => { if (e.key === "Escape" && m.open) { m.open = false; m.querySelector("summary").focus(); } });

  // Signed in on this browser: Sign in becomes Open workspace, and with Professional (as the app
  // last saw it) nothing offers Professional.
  const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  if (read("ws-session")) for (const a of document.querySelectorAll("[data-signin]")) { a.textContent = "Open workspace"; a.href = "/app"; }
  if (read("ws-session") && read("ws-plan") === "pro") document.documentElement.classList.add("pro");
  // Signed in: the footer also offers the app's problem report (site/ws/problem.js), after Report a bug.
  if (read("ws-session")) for (const bug of document.querySelectorAll('footer a[href$="/workstub/issues"]')) bug.after(Object.assign(document.createElement("a"), { href: "/app?report", textContent: "Report a problem" }));
}
