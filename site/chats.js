// Chat backups (keepChats): the list of kept chats with Delete for each and Delete all, each
// asked first. Shared by the app's Settings (site/app.js) and the account page, which any
// signed-in account reaches with or without a plan. call(method, path) is the page's API call.
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter((k) => k != null)); return e; };
export const size = (n) => (n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 ** 2).toFixed(1)} MB`);
// A session as people tell them apart: the first 8 characters of the agent's own id (the full
// name, claude-code-… or codex-…, in the title).
export const shortSession = (s) => s.replace(/^(claude-code|codex)-/, "").slice(0, 8);
const plural = (n) => `${n} chat backup${n === 1 ? "" : "s"}`;
// A time as its day in this browser's time zone (a chat without work has only its last event's time).
const pad = (n) => String(n).padStart(2, "0");
const localDay = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

export const listChats = async (call) => (await call("GET", "/v1/chats")).chats;

// Deletes one chat once the user says yes; true if it was deleted.
export async function deleteChat(call, chat) {
  const when = chat.date ?? (chat.last ? localDay(chat.last) : null);
  if (!confirm(`Delete the chat backup of ${chat.session}${when ? ` (${when})` : ""}? It's removed from your account now and can't be recovered. Your hours stay.`)) return false;
  await call("DELETE", `/v1/chats/${encodeURIComponent(chat.session)}`);
  return true;
}

// Renders the list into box; returns load(), which fetches and draws it again.
export function chatBackups(box, call, { onChange = () => {} } = {}) {
  const err = el("p", { className: "err", role: "alert" });
  const fail = (e) => { err.textContent = e.message || String(e); };
  async function load() {
    err.textContent = "";
    let chats;
    try { chats = await listChats(call); } catch (e) { box.replaceChildren(err); return fail(e); }
    if (!chats.length) {
      box.replaceChildren(el("div", { className: "empty" }, el("b", { textContent: "No chat backups." }), el("p", { className: "small muted", textContent: "With Keep each session's chat on (Professional), each session's chat is kept here, encrypted so only you can read it." })), err);
      return;
    }
    const rows = chats.map((c) => {
      const del = el("button", { type: "button", className: "del", textContent: "Delete" });
      del.setAttribute("aria-label", `Delete the chat of ${c.session}`);
      del.addEventListener("click", async () => {
        err.textContent = "";
        try { if (await deleteChat(call, c)) { await load(); onChange(); } } catch (e) { fail(e); }
      });
      return el("tr", {},
        el("td", { className: "nw", textContent: shortSession(c.session), title: c.session }), el("td", { className: "full last", textContent: c.client ?? "Unassigned" }),
        el("td", { className: "nw", textContent: c.date ?? (c.last ? localDay(c.last) : "") }), el("td", { className: "n", textContent: size(c.bytes) }), el("td", { className: "end" }, del));
    });
    const all = el("button", { type: "button", textContent: "Delete all chats" });
    all.addEventListener("click", async () => {
      err.textContent = "";
      if (!confirm(`Delete all ${plural(chats.length)}? They're removed from your account now and can't be recovered. Your hours stay; with Keep each session's chat on, only new sessions' chats are kept.`)) return;
      try { await call("DELETE", "/v1/chats"); await load(); onChange(); } catch (e) { fail(e); }
    });
    box.replaceChildren(
      el("div", { className: "scroll" }, el("table", { className: "cardrows" },
        el("thead", {}, el("tr", {}, ...["Session", "Client", "Date"].map((t) => el("th", { textContent: t })), el("th", { className: "n", textContent: "Size" }), el("th", {}, el("span", { className: "trap", textContent: "Actions" })))),
        el("tbody", {}, ...rows))),
      el("p", { className: "actions" }, all), err);
  }
  load();
  return load;
}
