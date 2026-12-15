// Pings to the owner: business events, problem reports and a daily count, published to the alerts
// topic (SNS "workstub-alerts", which emails ALERT_EMAIL: scripts/aws_setup.py). One publisher
// behind one interface, publish({ subject, message }): SNS in production (server/outside.mjs),
// a recording one in local dev and tests (server/fakes.mjs).
//
// Events never fail or slow the request that caused them: each is started and not awaited, and
// its failure is only logged (with no address: app.mjs redact). flush(ms) waits for the ones
// still going, at most ms (the Lambda awaits it once the answer is ready, so none is cut off when
// the function is frozen). A problem report is the request itself: it is awaited, and when it
// can't be published the person is told, and a metric (ProblemReportFailures) is emitted.
//
// Kept for it (DynamoDB, readable, no content):
//   signup#<h>               { at }  an account's first sign-in was published (400 days)
//   pings#day#<date>#<what>  { n }   new accounts and computers that UTC day (8 days)
//   pings#daily#<date>       { at }  the daily message for that day was handled
//   pings#downloads          { total, at }  the release downloads counted at the last daily run
//   stripe-event#<id>        { at }  a Stripe event published, so a retry isn't (7 days)
import { createHash } from "node:crypto";

const DAY = 864e5;
const sha = (s) => createHash("sha256").update(s).digest("hex");
const ymd = (t) => new Date(t).toISOString().slice(0, 10);
const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
// What a computer or browser says about itself: one short line.
const oneLine = (v, max = 200) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, max) : "");

// A CloudWatch metric, written to the logs in Embedded Metric Format: one count in the Workstub
// namespace, no dimensions (each costs an alarm), with extra properties for reading the logs.
export const emf = (name, props = {}, at = Date.now()) => JSON.stringify({ _aws: { Timestamp: at, CloudWatchMetrics: [{ Namespace: "Workstub", Dimensions: [[]], Metrics: [{ Name: name, Unit: "Count" }] }] }, [name]: 1, ...props });
// Straight to stdout: in Lambda, console.log adds a prefix, and EMF lines must be JSON alone.
const writeLine = (line) => process.stdout.write(line + "\n");

// What a problem report may carry beside what happened: the app's or the plugin's.
const DETAILS = { appVersion: "App version", page: "Page", browser: "Browser", lastError: "Last error", pluginVersion: "Plugin version", os: "OS", lastSyncError: "Last sync error" };
export const MAX_PROBLEM = 5000;

// publish: ({ subject, message }) => Promise. store: the server's (get, put with guard, incr).
// log: (...args) logs an error, redacted. metric(line): an EMF line out. downloads(): the release
// downloads' total so far (GitHub), or throws. limit(name, max, ms): app.mjs's rate limit.
export function pings({ publish, store, now = () => Date.now(), log = console.error, metric = writeLine, downloads, limit, HttpError }) {
  const pending = new Set();
  // Started now, never awaited by the request; a failure is logged.
  function later(subject, message) {
    const p = Promise.resolve().then(() => publish({ subject, message })).catch((e) => log(`ping "${subject}" not published:`, e));
    pending.add(p);
    p.finally(() => pending.delete(p));
  }
  // Fire-and-forget for a whole step (reading the store, then publishing): its errors are logged.
  const background = (what, fn) => {
    const p = Promise.resolve().then(fn).catch((e) => log(`${what} failed:`, e));
    pending.add(p);
    p.finally(() => pending.delete(p));
  };
  // Waits for what is still going (and what that starts), at most ms. true: all of it settled.
  async function flush(ms = 1000) {
    if (!pending.size) return true;
    let timer, over = false;
    const gaveUp = new Promise((r) => { timer = setTimeout(() => { over = true; r(); }, ms); });
    try {
      while (pending.size && !over) await Promise.race([Promise.allSettled([...pending]), gaveUp]);
      return !pending.size;
    } finally { clearTimeout(timer); }
  }
  const count = (what) => store.incr(`pings#day#${ymd(now())}#${what}`, Math.ceil((now() + 8 * DAY) / 1000));

  // The first sign-in of an address that has no account yet. Checked after it signed in.
  function signedIn(email, how) {
    background("new account check", async () => {
      const mark = `signup#${sha(email)}`;
      if (await store.get(mark)) return;
      const known = await store.get(`acct#${sha(email)}`);
      const expires = Math.ceil((now() + 400 * DAY) / 1000);
      if (!(await store.put(mark, { at: new Date(now()).toISOString() }, expires, { field: "at" })) || known) return;
      await count("accounts");
      later("Workstub: new account", `${email} signed in for the first time (${how}).\n`);
    });
  }

  // A computer the account didn't have, saved (server/records.mjs). about: what its helper said.
  function computer(email, about, total) {
    const os = oneLine(about?.os, 40) || "unknown", version = oneLine(about?.version, 40) || "unknown";
    background("new computer", async () => {
      await count("computers");
      later("Workstub: new computer", `${email} connected a computer: OS ${os}, plugin ${version}. The account has ${plural(total, "computer")} now.\n`);
    });
  }

  // Once a day (handle.schedule): release downloads since the last run, and the previous UTC
  // day's new accounts and computers. Sent when any of them isn't 0. Never throws.
  async function daily() {
    try {
      const day = ymd(now() - DAY);
      if (!(await store.put(`pings#daily#${day}`, { at: new Date(now()).toISOString() }, Math.ceil((now() + 8 * DAY) / 1000), { field: "at" }))) return;
      const lines = [];
      try {
        const total = await downloads();
        const was = await store.get("pings#downloads");
        await store.put("pings#downloads", { total, at: new Date(now()).toISOString() });
        if (was && total > was.total) lines.push(`${plural(total - was.total, "new download")} (total ${total})`);
      } catch (e) { log("daily: release downloads not counted:", e); }
      const n = async (what) => (await store.get(`pings#day#${day}#${what}`))?.n || 0;
      const [accounts, computers] = [await n("accounts"), await n("computers")];
      if (accounts || computers) lines.push(`${day}: ${plural(accounts, "new account")}, ${plural(computers, "new computer")}`);
      if (lines.length) later("Workstub: daily", lines.join("\n") + "\n");
    } catch (e) { log("daily pings failed:", e); }
  }

  // POST /v1/problems (lib/api.mjs's router doesn't have it: the account answers it, app.mjs).
  // { what, details?: { appVersion, page, browser, lastError, pluginVersion, os, lastSyncError } }
  async function problem(email, body, via) {
    const what = typeof body?.what === "string" ? body.what.trim() : "";
    if (!what) throw new HttpError(400, "Say what happened.");
    if (what.length > MAX_PROBLEM) throw new HttpError(400, `At most ${MAX_PROBLEM} characters.`);
    const d = body.details && typeof body.details === "object" ? body.details : {};
    const details = Object.entries(DETAILS).map(([k, label]) => [label, oneLine(d[k], 1000)]).filter(([, v]) => v);
    await limit(`problem#${sha(email)}`, 5, 3600e3);
    const message = [`Reply to: ${email}`, `Sent from: ${via}`, "", "What happened:", what, "", ...(details.length ? ["Details:", ...details.map(([k, v]) => `${k}: ${v}`), ""] : [])].join("\n");
    try { await publish({ subject: "Workstub: problem report", message }); }
    catch (e) {
      metric(emf("ProblemReportFailures", {}, now()));
      log("problem report not published:", e);
      throw new HttpError(502, "It couldn't be sent. Try again in a few minutes, or write to support@workstub.dev.");
    }
    return { sent: true };
  }

  return { later, flush, signedIn, computer, daily, problem, metric: (name, props) => metric(emf(name, props, now())) };
}
