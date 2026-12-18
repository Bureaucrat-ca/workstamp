// Google Analytics. In the EU/EEA, the UK, Switzerland and Québec, and wherever the place is
// unknown (/api/geo, asked once per tab), only after the visitor says yes: until then nothing is
// loaded or stored (beyond the choice itself). Elsewhere it loads. Only the bar stores an answer,
// so an answer means a place that asks: then the privacy page's switch (data-consent, "Analytics:
// on/off", hidden otherwise) changes it, and the choice stays.
// Browsers that ask not to be tracked (Global Privacy Control, Do Not Track) never load it and
// never see the question.
//
// Where a visit came from (UTM tags, the linking site) is kept for this tab only, so a visitor
// who says yes on a later page is still credited to the ad that brought them.
// Events: install_click (copy buttons), trial_click (a "Get Professional" link), github_click,
// sign_in, checkout_start, plan_active (back from a paid checkout, /account?paid=1); a stored
// variant goes along as price_variant. None carries anything the visitor typed.
(() => {
  const ID = "G-WR1DBD96KG";
  const KEY = "ws-consent";
  const get = (s, k) => { try { return s.getItem(k); } catch { return null; } };
  const set = (s, k, v) => { try { s.setItem(k, v); } catch {} };
  const quiet = navigator.globalPrivacyControl === true || navigator.doNotTrack === "1";
  if (!get(sessionStorage, "ws-landing")) set(sessionStorage, "ws-landing", JSON.stringify({ url: location.href, ref: document.referrer }));
  const queue = [];
  let on = false;
  window.wsTrack = (name, params = {}) => (on ? gtag("event", name, params) : queue.push([name, params]));

  // The switch shows only after an answer, and never with GPC or Do Not Track (nothing to switch).
  const label = (state) => document.querySelectorAll("[data-consent]").forEach((a) => {
    a.textContent = "Analytics: " + state;
    const row = a.closest(".consent-row") || a;
    row.hidden = quiet || !get(localStorage, KEY);
  });
  const labelled = (state) => (document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", () => label(state)) : label(state));

  function start() {
    if (on) return;
    on = true;
    labelled("on");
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
    css.textContent = "#ws-consent{position:fixed;left:16px;right:16px;bottom:16px;max-width:420px;margin-left:auto;z-index:50;background:#fff;color:#202824;border:1px solid #d3e2d9;border-radius:6px;padding:12px 16px;font:14px/1.5 -apple-system,BlinkMacSystemFont,'Segoe UI','Noto Sans',Helvetica,Arial,sans-serif;display:flex;gap:12px;align-items:center;flex-wrap:wrap}#ws-consent p{margin:0;flex:1 1 220px}#ws-consent a{color:#20583d}#ws-consent div{display:flex;gap:8px}#ws-consent button{font-family:inherit;font-size:14px;font-weight:500;line-height:20px;border:1px solid #d3e2d9;border-radius:6px;min-height:32px;padding:5px 16px;cursor:pointer;background:#f3f8f5;color:#202824}#ws-consent button:hover{background:#e5f2ea}#ws-consent button[data-a=yes]{background:#20583d;border-color:#20583d;color:#fff}";
    box.prepend(css);
    box.addEventListener("click", (e) => {
      const a = e.target.closest("button")?.dataset.a;
      if (!a) return;
      set(localStorage, KEY, a);
      box.remove();
      if (a === "yes") start(); else labelled("off");
    });
    document.body.append(box);
  }

  // The privacy page's switch (data-consent) lets anyone change their answer.
  document.addEventListener("click", (e) => {
    const t = e.target.closest("a");
    if (!t) return;
    if (t.hasAttribute("data-consent")) {
      e.preventDefault();
      if (quiet) return;
      if (on) { set(localStorage, KEY, "no"); location.reload(); } else { set(localStorage, KEY, "yes"); document.getElementById("ws-consent")?.remove(); start(); }
      return;
    }
    const href = t.getAttribute("href") || "";
    if (t.dataset.track) wsTrack(t.dataset.track, { page: location.pathname });
    else if (href.includes("#install")) wsTrack("install_click");
    else if (href.includes("github.com")) wsTrack("github_click");
  });

  labelled("off");
  if (quiet) return;
  const choice = get(localStorage, KEY);
  if (choice === "yes") return start();
  if (choice === "no") return;
  // Where the visitor is decides whether to ask; not knowing means asking.
  const known = get(sessionStorage, "ws-geo");
  const asked = known ? Promise.resolve(known === "ask") : fetch("/api/geo").then((r) => r.json()).then((g) => g.banner !== false, () => true);
  asked.then((banner) => {
    set(sessionStorage, "ws-geo", banner ? "ask" : "free");
    if (!banner) start();
    else if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", ask);
    else ask();
  });
})();
