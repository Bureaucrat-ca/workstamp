// account.html's script (a file of its own: the site's Content-Security-Policy allows no inline scripts).
{
  const $ = (id) => document.getElementById(id);
  const show = (id) => {
    for (const s of document.querySelectorAll(".step")) s.hidden = s.id !== id;
    if (id === "s-email") { googleButton(); $("title").textContent = "Sign in to Workstub"; document.querySelector("main").classList.remove("wide-plan"); document.documentElement.classList.remove("pro"); }
  };
  const err = (t) => ($("err").textContent = t || "");
  const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} } };
  async function api(method, path, body) {
    const res = await fetch(path, { method, headers: { "Content-Type": "application/json", ...(store.get("ws-session") ? { Authorization: "Bearer " + store.get("ws-session") } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const out = await res.json().catch(() => ({}));
    // Signed out, or this needs a sign-in on this page (again, or just now): sign in, then retry.
    if (out.signIn && store.get("ws-session")) { store.set("ws-session", null); show("s-email"); $("who").textContent = out.error; }
    if (!res.ok) throw new Error(out.error || "Something went wrong.");
    return out;
  }
  async function refresh() {
    if (!store.get("ws-session")) return show("s-email");
    try {
      const p = await api("GET", "/api/plan");
      $("who").textContent = "Signed in as " + p.email + ".";
      $("title").textContent = "Your account";
      document.querySelector("main").classList.add("wide-plan");
      show("s-plan");
      $("buy").hidden = !!p.plan; $("manage").hidden = !p.plan;
      document.documentElement.classList.toggle("pro", !!p.plan);
      listKeys();
      listConnections();
      import("/chats.js").then((m) => m.chatBackups($("chat-list"), api)).catch((x) => err(x.message));
      if (p.plan && /[?&]paid=1/.test(location.search)) { window.wsTrack?.("plan_active", { plan: p.plan }); history.replaceState(null, "", "/account"); }
      $("plan-title").textContent = p.plan ? "Workstub Professional" : "Start Workstub Professional";
      $("plan-text").textContent = p.plan ? "Active until " + new Date(p.end || p.until).toLocaleDateString("en-CA", { dateStyle: "medium" }) + "." : "Your account is free: your computers sync to it, and your agent can use it through the MCP server and the API. Professional makes, proves and delivers your documents.";
    } catch (e) { store.set("ws-session", null); show("s-email"); err(e.message); }
  }
  const signedIn = (session) => { store.set("ws-session", session); window.wsTrack?.("sign_in"); refresh(); };
  // Sign in with Google: Google's script and button, loaded only when signed out.
  let google;
  function googleButton() {
    google ||= api("GET", "/api/config").then(({ googleClientId }) => googleClientId && new Promise((ok, fail) => {
      const s = Object.assign(document.createElement("script"), { src: "https://accounts.google.com/gsi/client", async: true, onerror: fail, onload: () => {
        window.google.accounts.id.initialize({ client_id: googleClientId, callback: async (r) => {
          err();
          try { signedIn((await api("POST", "/api/login/google", { credential: r.credential })).session); } catch (x) { err(x.message); }
        } });
        window.google.accounts.id.renderButton($("google"), { theme: "outline", size: "large", text: "signin_with" });
        $("google-in").hidden = false;
        ok();
      } });
      document.head.append(s);
    })).catch(() => {});
  }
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
  for (const b of document.querySelectorAll("[data-plan]")) b.addEventListener("click", async () => {
    err();
    try { window.wsTrack?.("checkout_start", { plan: b.dataset.plan }); const { url } = await api("POST", "/api/checkout", { plan: "pro" }); location.href = url; } catch (x) { err(x.message); }
  });
  $("manage").addEventListener("click", async () => { err(); try { location.href = (await api("POST", "/api/portal")).url; } catch (x) { err(x.message); } });
  async function listKeys() {
    const { keys } = await api("GET", "/api/apikeys");
    $("key-list").replaceChildren(...keys.map((k) => {
      const li = document.createElement("li");
      const b = Object.assign(document.createElement("button"), { type: "button", textContent: "Delete" });
      b.addEventListener("click", async () => { if (!confirm(`Delete the key "${k.name}"? Anything using it stops working.`)) return; err(); try { await api("DELETE", "/api/apikeys/" + k.id); listKeys(); } catch (x) { err(x.message); } });
      li.append(Object.assign(document.createElement("span"), { textContent: `${k.name}, made ${new Date(k.created).toLocaleDateString("en-CA", { dateStyle: "medium" })}` }), b);
      return li;
    }));
  }
  async function listConnections() {
    const { connections } = await api("GET", "/api/connections");
    const day = (t) => new Date(t).toLocaleDateString("en-CA", { dateStyle: "medium" });
    $("conn-list").replaceChildren(...(connections.length ? connections.map((c) => {
      const li = document.createElement("li");
      const b = Object.assign(document.createElement("button"), { type: "button", textContent: "Remove" });
      b.addEventListener("click", async () => { if (!confirm(`Remove "${c.name || "this app"}"? It stops working now.`)) return; err(); try { await api("DELETE", "/api/connections/" + c.id); listConnections(); } catch (x) { err(x.message); } });
      li.append(Object.assign(document.createElement("span"), { textContent: `${c.name || "An app"}${c.host ? ` (${c.host})` : ""}, since ${day(c.since)}, last used ${day(c.used)}` }), b);
      return li;
    }) : [Object.assign(document.createElement("li"), { textContent: "None." })]));
  }
  $("key-new").addEventListener("submit", async (e) => {
    e.preventDefault(); err();
    try { const k = await api("POST", "/api/apikeys", { name: $("key-name").value }); $("key-value").textContent = k.key; $("key-made").hidden = false; $("key-name").value = ""; listKeys(); } catch (x) { err(x.message); }
  });
  $("export").addEventListener("click", async () => {
    err();
    try {
      const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([JSON.stringify(await api("GET", "/api/account/export"), null, 2)], { type: "application/json" })), download: "workstub-data.json" });
      a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    } catch (x) { err(x.message); }
  });
  $("del").addEventListener("click", () => { $("del-form").hidden = false; $("del-email").focus(); });
  $("del-form").addEventListener("submit", async (e) => {
    e.preventDefault(); err();
    try { await api("POST", "/api/account/delete", { confirm: $("del-email").value }); store.set("ws-session", null); $("del-form").hidden = true; show("s-email"); $("who").textContent = "Your account and everything we held for it are deleted."; } catch (x) { err(x.message); }
  });
  $("out").addEventListener("click", async () => { try { await api("POST", "/api/logout"); } catch {} store.set("ws-session", null); $("who").textContent = "Signed out."; show("s-email"); });
  $("out-all").addEventListener("click", async () => {
    if (!confirm("Sign out every browser, computer and app from your account? They must sign in again.")) return;
    err();
    try { await api("POST", "/api/logout", { everywhere: true }); store.set("ws-session", null); show("s-email"); $("who").textContent = "Signed out everywhere. Computers and apps sign in again to keep syncing."; } catch (x) { err(x.message); }
  });
  refresh();
}
