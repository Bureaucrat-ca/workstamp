// account.html's script (a file of its own: the site's Content-Security-Policy allows no inline
// scripts). Signing in: Google, or a code emailed to you. Signed in, the account lives in the app
// (/app#settings/account), where this page sends you, or back to where you came from (?next=).
(() => {
  const $ = (id) => document.getElementById(id);
  const err = (t) => ($("err").textContent = t || "");
  const store = (s) => ({ get: (k) => { try { return s.getItem(k); } catch { return null; } }, set: (k, v) => { try { v == null ? s.removeItem(k) : s.setItem(k, v); } catch {} } });
  const local = store(localStorage), tab = store(sessionStorage);
  // Where to go once signed in: a route of the app, never another site.
  const q = new URLSearchParams(location.search);
  const next = /^\/app(?:[?#].*)?$/.test(q.get("next") || "") ? q.get("next") : q.has("paid") ? "/app?paid=1#settings/account" : "/app";
  const go = () => location.replace(next);
  if (local.get("ws-session")) { go(); return; }

  // Why we're here: signed out, deleted, or asked to sign in again.
  const why = tab.get("ws-signin-msg");
  if (why) { $("who").textContent = why; tab.set("ws-signin-msg", null); }
  const show = (id) => { for (const s of document.querySelectorAll(".step")) s.hidden = s.id !== id; };
  async function api(method, path, body) {
    const res = await fetch(path, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || "Something went wrong.");
    return out;
  }
  const signedIn = (session) => { local.set("ws-session", session); window.wsTrack?.("sign_in"); go(); };
  // Sign in with Google: its place is held from the start (the email form doesn't move when the
  // button comes); its script loads beside the config; the place goes only if there is no Google.
  const gsi = new Promise((ok, fail) => document.head.append(Object.assign(document.createElement("script"), { src: "https://accounts.google.com/gsi/client", async: true, onload: ok, onerror: fail })));
  api("GET", "/api/config").then(async ({ googleClientId }) => {
    if (!googleClientId) throw new Error("no Google");
    await gsi;
    window.google.accounts.id.initialize({ client_id: googleClientId, callback: async (r) => {
      err();
      try { signedIn((await api("POST", "/api/login/google", { credential: r.credential })).session); } catch (x) { err(x.message); }
    } });
    window.google.accounts.id.renderButton($("google"), { theme: "outline", size: "large", text: "signin_with", width: Math.min(400, $("google").clientWidth || 400) });
  }).catch(() => { $("google-in").hidden = true; });
  // Checks a field before sending: marks it and says what's wrong, next to it.
  const valid = (input, message) => { const ok = input.checkValidity(); input.setAttribute("aria-invalid", !ok); if (!ok) { err(message); input.focus(); } return ok; };
  async function sendCode() {
    await api("POST", "/api/login", { email: $("email").value.trim() });
    $("sent-to").textContent = `We sent a 6-digit code to ${$("email").value.trim()}. It works for 15 minutes.`;
  }
  $("email-form").addEventListener("submit", async (e) => {
    e.preventDefault(); err();
    if (!valid($("email"), "Enter your email address, like you@example.com.")) return;
    try { await sendCode(); show("s-code"); $("code").value = ""; $("code").focus(); } catch (x) { err(x.message); }
  });
  $("resend").addEventListener("click", async () => { err(); try { await sendCode(); $("code").value = ""; $("code").focus(); } catch (x) { err(x.message); } });
  $("change").addEventListener("click", () => { err(); show("s-email"); $("email").focus(); });
  $("s-code").addEventListener("submit", async (e) => {
    e.preventDefault(); err();
    if (!valid($("code"), "Enter the 6-digit code from the email.")) return;
    try { signedIn((await api("POST", "/api/login/verify", { email: $("email").value, code: $("code").value })).session); } catch (x) { err(x.message); }
  });
  show("s-email");
})();
