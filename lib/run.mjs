// The delivery engine, shared by the schedule (workstamp deliver, run in the background when a
// session starts) and by hand (workstamp make). Documents are made on this computer; only what
// you send leaves it: the files emailed through Workstamp, and an encrypted client link.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { rootOf, sessions } from "./sessions.mjs";
import { adjustments, clientOf, clients, ledger, profile, saveLedger, saveProfile } from "./clients.mjs";
import { DEFAULT_SCHEDULE, DOCS, duePeriods, entries, localDate, periodEnd, periodStart } from "./deliver.mjs";
import { buildInvoice, invoicePdf, reportPdf, timesheetXlsx } from "./documents.mjs";
import { AccountError, account, call, planToken, shareLink, stampRoot } from "./account.mjs";
import { docHash } from "../site/invoice-view.js";

export const REVIEW_MS = 48 * 3600e3; // the contractor's time to check before the client gets it
const safe = (s) => String(s).replace(/[^\w.-]/g, "_");
export const outRoot = () => process.env.WORKSTAMP_OUT || join(homedir(), "Workstamp");
export const scheduleOf = (c) => ({ ...DEFAULT_SCHEDULE, ...c.schedule });
const sessionsOf = (name, all) => sessions().filter((s) => clientOf(s.cwd, all) === name);
const nice = (iso) => new Date(iso).toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric" });
const lastDay = (until) => localDate(new Date(Date.parse(until) - 1));
export const periodName = ({ from, until }) => `${nice(from)} to ${nice(lastDay(until) + "T12:00")}`;

// The ledger entry for a client's document, started at the period containing the day the client
// was added. A changed schedule continues from where the old one stopped.
function track(l, name, c, doc) {
  l[name] ??= {};
  const kind = scheduleOf(c)[doc];
  const t = (l[name][doc] ??= { periods: [] });
  t.next ??= periodStart(kind === "off" ? "month" : kind, c.opened || new Date(), c.opened).toISOString();
  t.kind = kind;
  return t;
}

// Builds one document for one period. Returns { files: [[name, Buffer]], invoice, empty }.
export async function build(name, doc, period, { number, stamp, all = clients() } = {}) {
  const c = all[name];
  const list = entries(sessionsOf(name, all), period.from, period.until, adjustments());
  if (!list.length) return { files: [], empty: true };
  const me = profile();
  const contractor = { name: me.from || account().email || "", email: account().email };
  const tag = `${safe(name)}-${localDate(period.from)}`;
  if (doc === "timesheet") return { files: [[`timesheet-${tag}.xlsx`, timesheetXlsx({ client: name, c, period, list })]] };
  if (doc === "invoice" && !list.some((e) => e.billable > 0)) return { files: [], empty: true };
  if (doc === "report") return { files: [[`report-${tag}.pdf`, reportPdf({ client: name, contractor, period, list, root: rootOf(uniqueSessions(list)) })]] };
  if (!me.from) throw new AccountError(`Add your business name first: workstamp setup --from "Your name"`);
  // One number per client and period, kept however many times the invoice is made again.
  const key = `${name}|${period.from}`;
  number ??= me.numbers?.[key];
  if (!number) {
    const seq = (me.seq || 0) + 1;
    number = `${new Date().getFullYear()}-${String(seq).padStart(4, "0")}`;
    saveProfile({ ...profile(), seq, numbers: { ...me.numbers, [key]: number } });
  }
  const inv = buildInvoice({ client: name, c, period, list, contractor, number, issued: new Date(), currency: c.currency || me.currency || "CAD", dueDays: c.dueDays ?? me.dueDays ?? 15 });
  if (stamp) inv.receipt = await stampRoot(inv.root, inv.sessions.length, await docHash(inv));
  return { invoice: inv, files: [[`invoice-${number}.pdf`, invoicePdf(inv)], [`invoice-${number}.json`, Buffer.from(JSON.stringify(inv, null, 2))]] };
}

const uniqueSessions = (list) => [...new Map(list.map((e) => [e.s.id, e.s])).values()];

function save(name, doc, files) {
  const dir = join(outRoot(), safe(name), doc);
  mkdirSync(dir, { recursive: true });
  for (const [f, data] of files) writeFileSync(join(dir, f), data);
  return files.map(([f]) => join(dir, f));
}

// The client link: the invoice, encrypted on this computer. Only the invoice: the page checks its
// stamp against everything in the payload, so any extra field reads as a changed invoice.
const linkFor = (inv) => shareLink(inv);

async function send({ to, client, subject, text, paths }) {
  const { token } = await planToken();
  const attachments = paths.filter((p) => !p.endsWith(".json")).map((p) => ({ name: p.split("/").pop(), data: readFileSync(p).toString("base64") }));
  return call("POST", "/api/deliver", { subject, text, attachments, ...(client ? { to: client } : {}) }, token);
}

function letter({ name, items, link, forClient }) {
  const me = profile();
  const lines = forClient
    ? [`Hello,`, "", `Attached: ${items.map((i) => `the ${i.doc} for ${periodName(i.period)}`).join(", ")}.`]
    : [`Your Workstamp delivery for ${name}:`, "", ...items.map((i) => `- ${i.doc[0].toUpperCase() + i.doc.slice(1)}, ${periodName(i.period)}`)];
  if (link) lines.push("", forClient ? "Open the invoice and check it against the work records:" : "Client link (opens the invoice and the records behind it):", link);
  if (!forClient) lines.push("", "Check the hours, change any with: workstamp hours " + name, "Then forward these to your client" + (clients()[name]?.sendToClient ? ", or let Workstamp send them in 48 hours." : "."));
  else lines.push("", me.from || "");
  lines.push("", "Workstamp · workstamp.dev");
  return lines.join("\n");
}

// Delivers every period that has ended, for every client, then sends what's waiting. Safe to run
// again at any time: a delivered period is never made twice, and unsent mail is retried.
export async function deliverDue({ now = new Date(), log = console.log } = {}) {
  await planToken();
  const all = clients();
  const l = ledger();
  for (const [name, c] of Object.entries(all)) {
    for (const doc of DOCS) {
      const t = track(l, name, c, doc);
      for (const period of duePeriods(t.kind, t.next, now, c.opened)) {
        const out = await build(name, doc, period, { stamp: true, all });
        t.periods.push({ ...period, files: out.empty ? [] : save(name, doc, out.files), number: out.invoice?.number, emailed: out.empty ? "nothing" : null });
        t.next = period.until;
        saveLedger(l);
        log(`${name}: ${doc} for ${periodName(period)}${out.empty ? ": no work, nothing to send" : ""}`);
      }
    }
    await sendWaiting(name, c, l, now, log);
  }
}

async function sendWaiting(name, c, l, now, log) {
  const waiting = DOCS.flatMap((doc) => (l[name]?.[doc]?.periods || []).filter((p) => p.files.length && !p.emailed).map((p) => ({ doc, period: p })));
  if (waiting.length) {
    const inv = waiting.find((w) => w.doc === "invoice");
    const link = inv ? await linkFor(JSON.parse(readFileSync(inv.period.files.find((f) => f.endsWith(".json")), "utf8"))) : null;
    await send({ subject: `Workstamp: ${name}, ${waiting.map((w) => w.doc).join(", ")}`, text: letter({ name, items: waiting, link }), paths: waiting.flatMap((w) => w.period.files) });
    for (const w of waiting) Object.assign(w.period, { emailed: now.toISOString(), link, clientDue: c.sendToClient && c.email ? new Date(now.getTime() + REVIEW_MS).toISOString() : undefined });
    saveLedger(l);
    log(`${name}: emailed to ${account().email}`);
  }
  if (!(c.sendToClient && c.email)) return;
  const ready = DOCS.flatMap((doc) => (l[name]?.[doc]?.periods || []).filter((p) => p.clientDue && !p.clientSent && Date.parse(p.clientDue) <= now.getTime()).map((p) => ({ doc, period: p })));
  if (!ready.length) return;
  // Made again first, so hours changed during the review are in what the client gets.
  let link = null;
  for (const r of ready) {
    const out = await build(name, r.doc, r.period, { number: r.period.number, stamp: true });
    if (out.empty) continue;
    r.period.files = save(name, r.doc, out.files);
    if (out.invoice) link = await linkFor(out.invoice);
  }
  await send({ client: c.email, subject: `${profile().from || "Your contractor"}: ${ready.map((r) => r.doc).join(", ")}, ${periodName(ready[0].period)}`, text: letter({ name, items: ready, link, forClient: true }), paths: ready.flatMap((r) => r.period.files) });
  for (const r of ready) r.period.clientSent = now.toISOString();
  saveLedger(l);
  log(`${name}: sent to ${c.email}`);
}

// A period by name: "current" (so far), "last" (the last one delivered, or the previous one),
// or any date inside it.
export function resolvePeriod(name, doc, spec = "current", now = new Date()) {
  const c = clients()[name];
  const kind = scheduleOf(c)[doc] === "off" ? "month" : scheduleOf(c)[doc];
  const delivered = ledger()[name]?.[doc]?.periods?.filter((p) => p.files?.length) || [];
  if (spec === "current") return { from: periodStart(kind, now, c.opened).toISOString(), until: now.toISOString(), partial: true };
  if (spec === "last") {
    if (delivered.length) return delivered.at(-1);
    const until = periodStart(kind, now, c.opened);
    return { from: periodStart(kind, new Date(until.getTime() - 1), c.opened).toISOString(), until: until.toISOString() };
  }
  const d = new Date(spec + (spec.length === 10 ? "T12:00" : ""));
  if (isNaN(d)) throw new AccountError(`--period is current, last, or a date like 2026-12-01`);
  const from = periodStart(kind, d, c.opened);
  return delivered.find((p) => p.from === from.toISOString()) || { from: from.toISOString(), until: periodEnd(kind, from).toISOString() };
}

// Makes (or remakes) one document by hand. A delivered period keeps its invoice number.
export async function make(name, doc, spec, { email = false, toClient = false, now = new Date(), log = console.log } = {}) {
  const c = clients()[name];
  const period = resolvePeriod(name, doc, spec, now);
  let paid = true;
  try { await planToken(); } catch (e) { if (!(e instanceof AccountError)) throw e; paid = false; }
  if ((email || toClient) && !paid) throw new AccountError("Emailing needs Workstamp Professional. See: workstamp plan");
  const out = await build(name, doc, period, { number: period.number, stamp: paid && doc === "invoice" });
  if (out.empty) return log(`${name}: no work recorded in ${periodName(period)}.`);
  const paths = save(name, doc, out.files);
  const l = ledger();
  const known = l[name]?.[doc]?.periods?.find((p) => p.from === period.from && p.until === period.until);
  if (known) { Object.assign(known, { files: paths, revised: (known.revised || 0) + 1 }); saveLedger(l); }
  for (const p of paths) log(p);
  const link = email || toClient ? (out.invoice ? await linkFor(out.invoice) : null) : null;
  if (email) { await send({ subject: `Workstamp: ${name}, ${doc} for ${periodName(period)}`, text: letter({ name, items: [{ doc, period }], link }), paths }); log(`emailed to ${account().email}`); }
  if (toClient) {
    if (!c.email) throw new AccountError(`No email for ${name}: workstamp client ${name} --email billing@example.com`);
    await send({ client: c.email, subject: `${profile().from || "Your contractor"}: ${doc}, ${periodName(period)}`, text: letter({ name, items: [{ doc, period }], link, forClient: true }), paths });
    log(`sent to ${c.email}`);
  }
  if (!paid && doc === "invoice") log("Not stamped: stamps and scheduled delivery come with Workstamp Professional.");
}
