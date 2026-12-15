// Report a problem (POST /v1/problems, lib/api.mjs's docs: docs/api.md): a short form in a dialog,
// opened from the account menu ([data-report]) or the site footer's link (/app?report, shown only
// when signed in: site.js). "Include details" (on by default) adds the app's version
// (/version.json), the page, the browser and the last error the app saw.
import { $, el, call } from "/ws/core.js";

// The last error: one the page didn't catch, or one the API answered (core.js: ws-error).
let lastError = null;
const note = (m) => { if (m) lastError = String(m).slice(0, 1000); };
addEventListener("error", (e) => note(e.message || e.error?.message));
addEventListener("unhandledrejection", (e) => note(e.reason?.message || e.reason));
addEventListener("ws-error", (e) => note(e.detail));

const version = () => fetch("/version.json").then((r) => r.json()).then((v) => v.version).catch(() => null);

let dialog;
function build() {
  const what = el("textarea", { id: "report-what", name: "what", rows: 6, maxLength: 5000, required: true });
  const details = el("input", { type: "checkbox", name: "details", checked: true });
  const err = el("p", { className: "err" });
  err.setAttribute("role", "alert");
  const send = el("button", { className: "btn-primary", textContent: "Send" });
  const cancel = el("button", { type: "button", textContent: "Cancel" });
  const form = el("form", {},
    el("label", { htmlFor: "report-what", textContent: "What happened?" }), what,
    el("label", { className: "check" }, details, " Include details"),
    err, el("div", { className: "acts" }, cancel, send));
  const sent = el("div", { className: "done", hidden: true }, el("p", { className: "sent", textContent: "Sent" }), el("div", { className: "acts" }, el("button", { type: "button", textContent: "Close", onclick: () => dialog.close() })));
  sent.firstChild.setAttribute("role", "status");
  const h = el("h2", { id: "report-h", textContent: "Report a problem" });
  dialog = el("dialog", { className: "report" }, h, form, sent);
  dialog.setAttribute("aria-labelledby", "report-h");
  cancel.addEventListener("click", () => dialog.close());
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    err.textContent = "";
    send.disabled = true;
    try {
      const body = { what: what.value };
      if (details.checked) body.details = { appVersion: (await version()) || undefined, page: location.pathname + location.hash, browser: navigator.userAgent, lastError: lastError || undefined };
      await call("POST", "/v1/problems", body);
      form.hidden = true; sent.hidden = false;
    } catch (e) { err.textContent = e.message; }
    send.disabled = false;
  });
  dialog.reset = () => { form.reset(); details.checked = true; err.textContent = ""; form.hidden = false; sent.hidden = true; };
  document.body.append(dialog);
}

export function open() {
  if (!dialog) build();
  dialog.reset();
  dialog.showModal();
  $("report-what").focus();
}

// The account menu's entry: the menu closes, the form opens.
document.addEventListener("click", (ev) => {
  const b = ev.target.closest("[data-report]");
  if (!b) return;
  b.closest("details")?.removeAttribute("open");
  open();
});

// Came from the footer's link (/app?report): the form, then the address without it.
export function fromLink() {
  const q = new URLSearchParams(location.search);
  if (!q.has("report")) return;
  q.delete("report");
  history.replaceState(null, "", location.pathname + (q.size ? `?${q}` : "") + location.hash);
  open();
}
