// Google Analytics, only after the visitor says yes. Until then nothing is loaded or stored
// (beyond the choice itself), and browsers that ask not to be tracked (Global Privacy Control,
// Do Not Track) never see the question.
//
// Where a visit came from (UTM tags, the linking site) is kept for this tab only, so a visitor
// who says yes on a later page is still credited to the ad that brought them.
// Events: install_click, github_click, sign_in, checkout_start, plan_active; the price test's
// variant goes along as price_variant.
(() => {
  const ID = "G-LLE8S1J4MG";
  const KEY = "ws-consent";
  const get = (s, k) => { try { return s.getItem(k); } catch { return null; } };
  const set = (s, k, v) => { try { s.setItem(k, v); } catch {} };
  const quiet = navigator.globalPrivacyControl === true || navigator.doNotTrack === "1";
  if (!get(sessionStorage, "ws-landing")) set(sessionStorage, "ws-landing", JSON.stringify({ url: location.href, ref: document.referrer }));
  const queue = [];
  let on = false;
  window.wsTrack = (name, params = {}) => (on ? gtag("event", name, params) : queue.push([name, params]));

  function start() {
    if (on) return;
    on = true;
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { dataLayer.push(arguments); };
    gtag("js", new Date());
    const landing = JSON.parse(get(sessionStorage, "ws-landing") || "{}");
    const first = !get(sessionStorage, "ws-sent");
    set(sessionStorage, "ws-sent", "1");
    gtag("config", ID, { price_variant: get(localStorage, "ws-variant") || undefined, ...(first && landing.url ? { page_location: landing.url, page_referrer: landing.ref || undefined } : {}) });
    const s = document.createElement("script");
    s.async = true;
    s.src = "https://www.googletagmanager.com/gtag/js?id=" + ID;
    document.head.append(s);
    for (const [n, p] of queue.splice(0)) gtag("event", n, p);
  }

  function ask() {
    if (document.getElementById("ws-consent")) return;
    const box = document.createElement("div");
    box.id = "ws-consent";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", "Analytics");
    box.innerHTML = '<p>Can we count your visit with Google Analytics? <a href="/privacy#analytics">Details</a></p><div><button type="button" data-a="no">No</button><button type="button" data-a="yes">Yes</button></div>';
    const css = document.createElement("style");
    css.textContent = "#ws-consent{position:fixed;left:16px;right:16px;bottom:16px;max-width:440px;margin-left:auto;z-index:50;background:#fdfdfb;color:#161616;border:1.5px solid #161616;padding:14px 16px;font:14px/1.5 'IBM Plex Sans',system-ui,sans-serif;display:flex;gap:12px;align-items:center;flex-wrap:wrap}#ws-consent p{margin:0;flex:1 1 220px}#ws-consent a{color:inherit}#ws-consent div{display:flex;gap:8px}#ws-consent button{font:500 11px 'IBM Plex Mono',monospace;letter-spacing:.12em;text-transform:uppercase;border:1px solid #161616;border-radius:0;min-height:40px;padding:0 16px;cursor:pointer;background:transparent;color:#161616}#ws-consent button[data-a=yes]{background:#161616;color:#fff}#ws-consent button:hover{border-color:#0c6b4c}";
    box.prepend(css);
    box.addEventListener("click", (e) => {
      const a = e.target.closest("button")?.dataset.a;
      if (!a) return;
      set(localStorage, KEY, a);
      box.remove();
      if (a === "yes") start();
    });
    document.body.append(box);
  }

  // A footer link (data-consent) lets anyone change their answer.
  document.addEventListener("click", (e) => {
    const t = e.target.closest("a");
    if (!t) return;
    if (t.hasAttribute("data-consent")) {
      e.preventDefault();
      if (quiet) return;
      if (get(localStorage, KEY) === "yes") { set(localStorage, KEY, "no"); location.reload(); } else ask();
      return;
    }
    const href = t.getAttribute("href") || "";
    if (href.includes("#install")) wsTrack("install_click");
    else if (href.includes("github.com")) wsTrack("github_click");
  });

  if (quiet) return;
  const choice = get(localStorage, KEY);
  if (choice === "yes") start();
  else if (choice !== "no") (document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", ask) : ask());
})();
