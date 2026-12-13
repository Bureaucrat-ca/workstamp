#!/usr/bin/env node
// workstub: your coding sessions, ready to invoice. Recording, exports and checks run offline;
// scheduled delivery, stamps and email come with Workstub Professional.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { home } from "../lib/store.mjs";
import { placeOf, rootOf, sessions, shortId } from "../lib/sessions.mjs";
import { assignFolders, assignments, clients, firstLine, saveAssignments, saveClients, summaryOf, summaryPath } from "../lib/clients.mjs";
import { Invalid, assign as choose, clientFor, clientName, learned, totals } from "../lib/book.mjs";
import { DOCS, SCHEDULES, dayEntries, entryKey, localDate, periodEnd, periodStart } from "../lib/deliver.mjs";
import { book, make, outRoot, periodName, resolvePeriod } from "../lib/run.mjs";
import { scheduleOf } from "../lib/paperwork.mjs";
import { forgetChats, newRecordKey, sync as syncNow, useCode } from "../lib/sync.mjs";
import { pendingReset, recordKey, writeRecoveryCode } from "../lib/keys.mjs";
import { AccountError, account, accountToken, call, finishLogin, planToken, saveAccount, startLogin } from "../lib/account.mjs";
import { PUBLIC_KEY } from "../lib/tokens.mjs";
import { check } from "../site/invoice-view.js";
import { checkSeal } from "../site/seal.js";
import { AGENTS, importHint, importSessions } from "../lib/import.mjs";

const HELP = `workstub: your coding sessions, ready to invoice

Set up once:
  workstub setup --name "Your business" [--email you@example.com] [--address "..."] [--phone ...]
                  [--currency CAD] [--due-days 15] [--locale fr-CA] [--notes "Thank you"]
                  [--tax GST:5[:number]]... [--tax-id "GST/HST:123456789 RT0001"]...
                  your business on invoices; alone: shows it. "" clears a field.
                  [--hide-amounts on|off]   show money as •••• in earnings, the status line and the
                  app (also WORKSTUB_HIDE_AMOUNTS=1)
                  [--keep-chats on|off] [--delete-chats]   Professional: also keep each session's
                  chat (the agent's transcript), encrypted with your record key; off by default.
                  off stops new uploads and keeps past ones; --delete-chats deletes those.
  workstub client add <name> [--rate 110] [--email billing@client.com] [--send-to-client]
                       [--timesheet week] [--report month] [--invoice month]   (week, 2weeks, month, off)
                       [--cc a@client.com,b@client.com] [--contact "Jane Roy"] [--due-days 30]
                       [--address "..."] [--tax-id ...] [--tax HST:13]... [--notes "PO 4471"]
                       [--locale fr-CA]   documents in en, fr or es; "" clears
  workstub client <name> [same options]      change a client
  workstub client remove <name>              its work stays in the record
  workstub client                            list clients and their schedules

Who a session is for: your coding agent asks when a session starts in a new folder. Sessions in a
folder where you always chose the same client get that client automatically (auto).
  workstub assign <session|latest> <client>  a new name adds the client
  workstub assign <session|latest> --none    not client work
  workstub assign <session|latest> --clear   forget your choice

Work from before Workstub was installed, from the transcripts Claude Code and Codex keep (about 30 days):
  workstub import [--since 2026-11-01] [--agent claude-code|codex] [--dry-run]
                  marked as imported; then asks once per folder who the work is for

Every day:
  workstub log [--client name|none] [--since 2026-12-01]   none: unassigned
  workstub summary <session|latest> [text]   what a session was about, in your words
  workstub hours <client> [--period current|last|2026-12-01]
  workstub earnings [--client name] [--json]   today and this billing cycle, per client: recorded,
                                              billable, unbilled and invoiced (offline, instant)
  workstub hours <client> <session> <date> <hours|reset>    change billable hours

Your work, entry by entry (an entry is a session's work on one day, or work added by hand):
  workstub entries [--from 2026-12-01] [--to 2026-12-31] [--client name|none]   this month by default
  workstub edit <session|latest|key> [--date YYYY-MM-DD] [--hours N|reset] [--description "..."|reset]
                 [--billable|--not-billable] [--client name|--none|--clear]
                 --client moves the whole session; --date when it ran on more than one day
  workstub add --date YYYY-MM-DD --hours N --description "..." [--client name] [--not-billable]
                                              work added by hand, like a call; --date: today if left out
  workstub remove <key>                      work added by hand (recorded work: edit --not-billable)

Documents (by hand, any time):
  workstub make <client> <timesheet|report|invoice|all> [--period current|last|2026-12-01]
                 [--send me|client]           Professional: email them to you, or to the client
                                              (copied to its cc list and you)
  workstub documents                         what was made in the app or through the API
  workstub verify [invoice.json|file.pdf|file.xlsx]   check records, an invoice against them, or a
                                              Professional document's proof

Add --json to log, hours, earnings, setup, client, entries, edit, add, remove, make and documents for
scripts and agents. Signed in to Professional, the commands that change your book or make documents
work on your account, the same as the app.

Workstub Professional (30 days free):
  workstub login [email]                     sign in with a code sent by email
  workstub plan [--start] [--manage]
  workstub status                            what's been delivered and what's next
  workstub sync                              send new work to your account (runs by itself)
  workstub key [--use <recovery code>]       your record key's recovery code, or use it here
                 [--save [file]]             save it to a file only you can read
                 [--new [--yes]]             lost it? start over with a new key
  workstub logout

Records: ${home()}`;

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  if (i === -1) return fallback;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};
const has = (name) => { const i = args.indexOf(`--${name}`); if (i === -1) return false; args.splice(i, 1); return true; };
const flags = (name) => { const out = []; for (let v; (v = flag(name)) !== undefined;) out.push(v); return out; };
const asJson = has("json");
// The answer as JSON (--json), or as text for people.
const out = (body, text) => console.log(asJson ? JSON.stringify(body, null, 2) : text(body));
const enc = encodeURIComponent;
const fail = (msg) => { process.stderr.write(`workstub: ${msg}\n`); process.exit(1); };
const fmtDur = (ms) => { const m = Math.round(ms / 60000); return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`; };
const day = (iso) => new Date(iso).toLocaleDateString("en-CA", { month: "short", day: "2-digit" });

// Who each session is for (lib/book.mjs: clientFor): { client: name | false | null, clientHow }.
function whoFor() {
  clients(); // moves clients from folders to choices, once
  const chosen = assignments(), known = learned(chosen);
  return (s) => clientFor(s.id, placeOf(s.cwd), chosen, known);
}
// Sessions that ran at the same time (lib/book.mjs: overlaps): both are billed as recorded.
const alongside = (e) => (e.overlaps?.length ? `  (at the same time as ${e.overlaps.join(", ")})` : "");
const label = ({ client, clientHow }) => (client ? client : client === false ? "not client" : "unassigned") + (clientHow === "auto" ? " (auto)" : "");

function pick({ client, since, until }) {
  const who = whoFor();
  return sessions({ since, until }).filter((s) => !client || who(s).client === (client === "none" ? null : client));
}

function log() {
  const list = pick({ client: flag("client"), since: flag("since"), until: flag("until") });
  const who = whoFor();
  if (asJson) return console.log(JSON.stringify({ sessions: list.map((s) => ({ session: shortId(s), id: s.id, agent: s.agent, start: s.start, end: s.end, active: Math.round((s.active / 36e5) * 100) / 100, ...who(s), intact: s.chain.ok, imported: s.imported, summary: summaryOf(s) || null, tools: s.tools, files: s.files.length })) }, null, 2));
  if (!list.length) { const hint = importHint(); return console.log("No sessions recorded yet. Use your coding agent with the plugin installed, then run this again." + (hint ? `\n${hint}` : "")); }
  const rows = list.map((s) => [day(s.start), shortId(s), s.agent, fmtDur(s.active), label(who(s)), (s.chain.ok ? "" : "BROKEN ") + (s.imported ? "(imported) " : ""), firstLine(summaryOf(s)) || `${s.tools} tool calls, ${s.files.length} files`]);
  const w = [6, 8, 11, 7, 17];
  console.log(["DATE", "SESSION", "AGENT", "ACTIVE", "CLIENT"].map((h, i) => h.padEnd(w[i])).join("  ") + "  SUMMARY");
  for (const r of rows) console.log(r.slice(0, 5).map((c, i) => String(c).padEnd(w[i])).join("  ") + "  " + r[5] + r[6]);
  const total = list.reduce((a, s) => a + s.active, 0);
  const imported = list.filter((s) => s.imported).length;
  console.log(`${list.length} sessions${imported ? ` (${imported} imported)` : ""} · ${fmtDur(total)} active · root ${rootOf(list).slice(0, 12)}`);
}

// Fields as the API takes them: "" clears one (null).
function fields(body) {
  return (key, v, as = (x) => x) => { if (v !== undefined) body[key] = v === "" ? null : as(v); };
}
const upper = (v) => v.toUpperCase();
// --tax NAME:RATE[:NUMBER], repeated; --tax "" clears.
const taxList = (list) => (list.length === 1 && list[0] === "" ? null : list.length ? list.map((t) => { const [name, rate, ...n] = t.split(":"); return { name, rate: Number(rate), ...(n.length ? { number: n.join(":") } : {}) }; }) : undefined);

async function setup() {
  const body = {}, set = fields(body);
  const name = flag("name"), from = flag("from");
  set("name", name ?? from);
  for (const k of ["address", "email", "phone", "notes", "locale"]) set(k, flag(k));
  set("currency", flag("currency"), upper);
  set("paymentTermsDays", flag("due-days"), Number);
  const taxes = taxList(flags("tax"));
  if (taxes !== undefined) body.taxes = taxes;
  const ids = flags("tax-id");
  if (ids.length) body.taxIds = ids.length === 1 && ids[0] === "" ? null : ids.map((t) => { const i = t.indexOf(":"); return { name: i < 0 ? t : t.slice(0, i), number: i < 0 ? "" : t.slice(i + 1) }; });
  const keep = flag("keep-chats"), drop = has("delete-chats"), hide = flag("hide-amounts");
  if (hide !== undefined && !["on", "off"].includes(hide)) fail("--hide-amounts is on or off");
  if (hide) body.hideAmounts = hide === "on";
  if (keep !== undefined && !["on", "off"].includes(keep)) fail("--keep-chats is on or off");
  if (keep) body.keepChats = keep === "on";
  const api = await book();
  const s = Object.keys(body).length ? await api("PATCH", "/v1/settings", {}, body) : await api("GET", "/v1/settings");
  if (drop) {
    const token = await accountToken();
    s.deletedChats = (await call("DELETE", "/api/sync/chats", null, token)).deleted;
    forgetChats();
  }
  out(s, (s) => `${s.name || '(no business name: workstub setup --name "Your business")'} · ${s.currency || "CAD"} · invoices due in ${s.paymentTermsDays ?? 15} days${s.keepChats ? " · chats kept" : ""}${s.hideAmounts ? " · amounts hidden" : ""}` +
    (s.deletedChats != null ? `\nDeleted ${s.deletedChats} uploaded chat${s.deletedChats === 1 ? "" : "s"}.` : ""));
  if (!asJson) { const hint = importHint(); if (hint) console.log(hint); }
}

// A client's details as the API takes them (PUT /v1/clients/<name>), from the options given.
function clientBody(old) {
  const body = {}, set = fields(body);
  for (const k of ["email", "contact", "notes", "locale", "address"]) set(k, flag(k));
  set("taxId", flag("tax-id"));
  set("cc", flag("cc"), (v) => v.split(",").map((e) => e.trim()).filter(Boolean));
  set("paymentTermsDays", flag("due-days"), Number);
  set("rate", flag("rate"), (v) => Number(v) || null);
  set("currency", flag("currency"), upper);
  const taxes = taxList(flags("tax"));
  if (taxes !== undefined) body.taxes = taxes;
  const schedule = { ...old.schedule };
  for (const doc of DOCS) {
    const v = flag(doc);
    if (v === undefined) continue;
    if (!SCHEDULES.includes(v)) fail(`--${doc} is one of ${SCHEDULES.join(", ")}`);
    body.schedule = Object.assign(schedule, { [doc]: v });
  }
  if (has("send-to-client")) body.sendToClient = true;
  if (has("contractor-only")) body.sendToClient = false;
  if (body.sendToClient && !("email" in body ? body.email : old.email)) fail("--send-to-client needs the client's email: --email billing@client.com");
  return body;
}

function describe(c) {
  const s = scheduleOf(c);
  const when = DOCS.map((d) => `${d} ${s[d] === "2weeks" ? "every 2 weeks" : s[d] === "off" ? "off" : "every " + s[d]}`).join(", ");
  const more = [c.contact && `attn ${c.contact}`, c.cc?.length && `cc ${c.cc.join(", ")}`, c.paymentTermsDays != null && `due in ${c.paymentTermsDays} days`, c.locale].filter(Boolean).join(" · ");
  return `${c.name}${c.rate ? `  ${c.rate}/h` : ""}\n  ${when}\n  to you${c.sendToClient ? ` and to ${c.email} after 48 hours` : c.email ? ` (client: ${c.email})` : ""}${more ? `\n  ${more}` : ""}`;
}

async function client() {
  clients(); // moves clients from folders to choices, once
  const [sub, name, folder] = args.slice(1);
  const call = await book();
  const list = (await call("GET", "/v1/clients")).clients;
  if (sub === "add") {
    if (!name || name.startsWith("--")) fail("usage: workstub client add <name> [--rate 110] [--email billing@client.com]");
    const c = await call("PUT", `/v1/clients/${enc(name)}`, {}, clientBody(list.find((x) => x.name === name) || {}));
    // Older versions took a folder: its sessions become this client's.
    if (folder && !folder.startsWith("--")) { const n = assignFolders([[name, resolve(folder)]]); console.log(`${n} session${n === 1 ? "" : "s"} in ${resolve(folder)} now for ${name}.`); }
    return out(c, describe);
  }
  if (sub === "remove") {
    if (!name) fail("usage: workstub client remove <name>");
    return out(await call("DELETE", `/v1/clients/${enc(name)}`), (r) => `Removed ${r.deleted}. Its work stays in the record.`);
  }
  if (sub && sub !== "list") {
    const old = list.find((x) => x.name === sub);
    if (!old) fail(`no client ${sub}: workstub client add ${sub}`);
    return out(await call("PUT", `/v1/clients/${enc(sub)}`, {}, clientBody(old)), describe);
  }
  out({ clients: list }, ({ clients: l }) => (l.length ? l.map(describe).join("\n") : "No clients yet: workstub client add <name>"));
}

// Who a session is for: a client (added if new), not client work (--none), or back to what was
// learned for its folder (--clear).
function assignCmd() {
  const none = has("none"), clear = has("clear");
  const ref = args[1], name = args.slice(2).join(" ").trim();
  if (!ref || (!none && !clear && !name)) fail("usage: workstub assign <session|latest> <client> | --none | --clear");
  const s = findSession(ref);
  if (!s) fail(`no session ${ref}`);
  const all = clients();
  let client = clear ? undefined : null;
  if (!none && !clear) {
    try { client = clientName(name); } catch (e) { if (e instanceof Invalid) fail(e.message); throw e; }
    if (!all[client]) { all[client] = { opened: new Date().toISOString() }; saveClients(all); console.log(`Added client ${client}.`); }
  }
  saveAssignments(choose(assignments(), s.id, placeOf(s.cwd), client, new Date().toISOString()));
  console.log(`${shortId(s)}: ${label(whoFor()(s))}`);
}

function findSession(ref) {
  const list = sessions();
  if (ref === "latest") {
    const cwd = flag("cwd");
    const mine = cwd ? list.filter((s) => s.cwd === cwd) : list;
    return mine.sort((a, b) => a.end.localeCompare(b.end)).at(-1);
  }
  return list.find((s) => shortId(s) === ref || s.session === ref || s.id === ref);
}

function summary() {
  const ref = args[1];
  if (!ref) fail("usage: workstub summary <session|latest> [text]");
  const s = findSession(ref);
  if (!s) fail(`no session ${ref}`);
  const text = args.slice(2).join(" ").trim();
  if (text) {
    mkdirSync(join(home(), "summaries"), { recursive: true });
    writeFileSync(summaryPath(s.id), text + "\n");
    return console.log(`${shortId(s)}: summary saved`);
  }
  console.log(summaryOf(s) || `${shortId(s)} has no summary yet.`);
}

export function buildReport({ name, rate, list }) {
  const root = rootOf(list);
  const lines = list.map((s) => ({ s, h: hours(s.active), text: summaryOf(s) || `${s.tools} tool calls across ${s.files.length} files` }));
  const total = lines.reduce((a, l) => a + l.h, 0);
  const money = (n) => n.toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const md = [
    `# Work report: ${name}`,
    "",
    `${day(list[0].start)} to ${day(list.at(-1).end)}, ${list.length} sessions, ${total} hours${rate ? `, ${money(total * rate)} at ${rate}/h` : ""}.`,
    "",
    "| Date | Session | Hours | Work |",
    "|---|---|---:|---|",
    ...lines.map((l) => `| ${day(l.s.start)} | ${shortId(l.s)} | ${l.h} | ${firstLine(l.text).replace(/\|/g, "\\|")} |`),
    "",
    "## Activity record",
    "",
    `Root \`${root}\``,
    "",
    "Check with `workstub verify <this file>`. It confirms these records have not changed since this report was written and that the report lists exactly them. It does not show whether the work was correct, the hours justified, or that all work was recorded.",
    "",
    "<!-- workstub",
    ...list.map((s) => `${s.id} ${s.chain.head}`),
    `root ${root}`,
    "-->",
    "",
  ].join("\n");
  const csv = ["date,session,hours,work", ...lines.map((l) => `${l.s.start.slice(0, 10)},${shortId(l.s)},${l.h},"${firstLine(l.text).replace(/"/g, '""')}"`)].join("\n") + "\n";
  return { md, csv, root, total };
}

function report() {
  const name = flag("client");
  if (!name) fail("usage: workstub report --client <name> [--since d] [--until d] [--out file]");
  const out = flag("out", `${name}-${new Date().toISOString().slice(0, 7)}.md`);
  const list = pick({ client: name, since: flag("since"), until: flag("until") });
  if (!list.length) fail(`no sessions for ${name} in that period`);
  const broken = list.filter((s) => !s.chain.ok);
  if (broken.length) fail(`${broken.length} session(s) fail their chain check; run workstub verify`);
  const { md, csv, total } = buildReport({ name, rate: clients()[name]?.rate, list });
  writeFileSync(out, md);
  writeFileSync(out.replace(/\.md$/, "") + ".csv", csv);
  console.log(`wrote ${out} and ${out.replace(/\.md$/, "")}.csv (${list.length} sessions, ${total} h)`);
}

async function hours() {
  const spec = flag("period", "current");
  const [name, ref, date, value] = args.slice(1);
  const all = clients();
  if (!name || !all[name]) fail("usage: workstub hours <client> [--period current|last|2026-12-01]");
  if (ref) {
    const s = sessions().find((x) => shortId(x) === ref || x.id === ref);
    if (!s || !/^\d{4}-\d\d-\d\d$/.test(date || "") || value === undefined) fail("usage: workstub hours <client> <session> <YYYY-MM-DD> <hours|reset>");
    if (value !== "reset" && !(Number(value) >= 0 && Number(value) <= 24)) fail("hours must be between 0 and 24");
    const e = await (await book())("PATCH", `/v1/entries/${enc(entryKey(s.id, date))}`, {}, { hours: value === "reset" ? null : Number(value) });
    return out(e, (e) => `${shortId(s)} on ${date}: ${value === "reset" ? "back to recorded time" : `${e.hours} billable hours`}`);
  }
  // The invoice period's entries as the API shows them (your changes applied), like the app.
  const period = resolvePeriod(all[name], "invoice", spec);
  const from = localDate(period.from), to = localDate(Date.parse(period.until) - 1);
  const list = (await (await book())("GET", "/v1/entries", { from, to, client: name })).entries;
  const billed = (e) => (e.billable ? e.hours : 0);
  const billable = Math.round(list.reduce((a, e) => a + billed(e), 0) * 100) / 100;
  const rate = all[name].rate;
  const amount = rate ? totals(list.filter((e) => e.billable && e.hours > 0), rate).subtotal : null; // as the invoice adds it up
  out({ client: name, from, to, partial: !!period.partial, entries: list, billable, amount }, () => {
    const lines = [`${name}, ${periodName(period)}${period.partial ? " (so far)" : ""}`];
    if (!list.length) return [...lines, "No work recorded in this period."].join("\n");
    lines.push("DATE        SESSION   RECORDED  BILLABLE  WORK");
    for (const e of list) lines.push(`${e.date}  ${(e.short || "by hand").padEnd(8)}  ${(e.recorded == null ? "" : fmtDur(e.recorded * 36e5)).padStart(8)}  ${billed(e).toFixed(2).padStart(8)}${e.edited.length ? "*" : " "} ${firstLine(e.description)}${alongside(e)}`);
    lines.push(`${list.length} entries · ${billable.toFixed(2)} billable hours${rate ? ` · ${amount.toFixed(2)}` : ""}${list.some((e) => e.edited.length) ? " · * changed by you" : ""}`);
    lines.push("Change one: workstub edit <session> --hours <hours>");
    return lines.join("\n");
  });
}

// Today's and this billing cycle's work, from this computer's book: never the network, so it is
// quick enough for a status line.
async function earningsCmd() {
  const { api } = await import("../lib/api.mjs");
  const { localBook } = await import("../lib/book-local.mjs");
  const { HIDDEN, cycleName, moneyText } = await import("../lib/earnings.mjs");
  const client = flag("client");
  const hide = process.env.WORKSTUB_HIDE_AMOUNTS === "1";
  const r = await api(localBook())("GET", "/v1/earnings", { ...(client ? { client } : {}), ...(hide ? { hide: "1" } : {}) });
  if (r.status !== 200) fail(r.body.error);
  const e = r.body;
  out(e, () => {
    if (!e.clients.length) return "No clients yet: workstub client add <name> [--rate 110]";
    const h = (n) => `${n.toFixed(2)} h`;
    const m = (n, c) => moneyText(n, c);
    const lines = [];
    for (const c of e.clients) {
      const priced = c.rate != null || e.hidden;
      lines.push(`${c.client}${c.rate != null ? ` · ${m(c.rate, c.currency)}/h` : e.hidden ? ` · ${HIDDEN}/h` : " · no rate: hours only"}`);
      lines.push(`  ${"Today".padEnd(16)}${h(c.today.recorded)} recorded · ${h(c.today.billable)} billable${priced ? ` · ${m(c.today.amount, c.currency)}` : ""}`);
      const cy = c.cycle;
      lines.push(`  ${cycleName(cy).padEnd(16)}${h(cy.recorded)} recorded · ${h(cy.billable)} billable · ${h(cy.unbilled.hours)} unbilled${priced ? ` (${m(cy.unbilled.amount, c.currency)})` : ""}${cy.invoiced.count ? ` · ${cy.invoiced.count} invoice${cy.invoiced.count === 1 ? "" : "s"}${priced ? ` (${m(cy.invoiced.amount, c.currency)})` : ""}` : ""}`);
    }
    const priced = e.totals.filter((t) => t.today.amount || t.cycle.unbilled || e.hidden);
    if (e.clients.length > 1 && priced.length) lines.push(`All clients: today ${priced.map((t) => m(t.today.amount, t.currency)).join(" + ")} · unbilled ${priced.map((t) => m(t.cycle.unbilled, t.currency)).join(" + ")}`);
    if (e.unassigned.today) lines.push(`Unassigned today: ${h(e.unassigned.today)} recorded (workstub assign)`);
    if (e.clients.some((c) => c.cycle.unbilled.hours > 0)) lines.push("Next: workstub make <client> all");
    return lines.join("\n");
  });
}

async function makeCmd() {
  // --send me|client; --email and --to-client are what older versions called them.
  const spec = flag("period", "current"), email = has("email"), toClient = has("to-client");
  const send = flag("send") ?? (toClient ? "client" : email ? "me" : undefined);
  if (send !== undefined && !["me", "client"].includes(send)) fail("--send is me or client");
  const [name, doc] = args.slice(1);
  if (!name || !clients()[name] || ![...DOCS, "all"].includes(doc)) fail("usage: workstub make <client> <timesheet|report|invoice|all> [--period current|last|2026-12-01] [--send me|client]");
  const made = [];
  for (const d of doc === "all" ? DOCS : [doc]) { const m = await make(name, d, spec, { send, log: asJson ? () => {} : console.log }); if (m) made.push(m); }
  if (asJson) console.log(JSON.stringify({ made }, null, 2));
}

// --- Entries: the API's (lib/api.mjs), on the book the commands work on (lib/run.mjs: book) ---
const ref = (e) => (e.kind === "manual" ? e.key : e.short || e.key);
const entryLine = (e) => `${ref(e).padEnd(10)}  ${e.date}  ${label(e).padEnd(17)}  ${e.hours.toFixed(2).padStart(5)}${e.edited.length ? "*" : " "} ${e.billable ? "" : "(not billable) "}${firstLine(e.description)}${alongside(e)}`;

// An entry's key from what the user has at hand: a key (m_..., <session>|<date>), or a session on
// this computer (short id, id or latest) with --date when it ran on more than one day.
function entryRef(given, date) {
  if (!given) fail("which entry? A session (s_..., latest) or a key from: workstub entries");
  if (given.startsWith("m_")) return given;
  const [sref, kdate] = given.split("|");
  const s = findSession(sref);
  if (!s) { if (kdate) return given; fail(`no session ${given} on this computer; use its key from: workstub entries --json`); }
  const days = dayEntries(s).map((e) => e.date);
  const day = kdate || date || (days.length === 1 ? days[0] : null);
  if (!day) fail(`${shortId(s)} has work on ${days.join(", ")}: add --date`);
  if (!days.includes(day)) fail(`${shortId(s)} has no work on ${day} (it has ${days.join(", ")})`);
  return entryKey(s.id, day);
}

async function entriesCmd() {
  const now = new Date();
  const from = flag("from", localDate(new Date(now.getFullYear(), now.getMonth(), 1))), to = flag("to", localDate(new Date(now.getFullYear(), now.getMonth() + 1, 0))), client = flag("client");
  const r = await (await book())("GET", "/v1/entries", { from, to, ...(client ? { client } : {}) });
  out(r, ({ entries: list }) => {
    if (!list.length) return `No work from ${from} to ${to}.`;
    const hours = list.filter((e) => e.billable).reduce((a, e) => a + e.hours, 0);
    return ["ENTRY       DATE        CLIENT              HOURS  DESCRIPTION", ...list.map(entryLine), `${list.length} entries · ${hours.toFixed(2)} billable hours${list.some((e) => e.edited.length) ? " · * changed by you" : ""}`].join("\n");
  });
}

async function edit() {
  const hours = flag("hours"), description = flag("description"), client = flag("client"), date = flag("date");
  const body = {};
  if (hours !== undefined) body.hours = hours === "reset" ? null : Number(hours);
  if (description !== undefined) body.description = description === "reset" ? null : description;
  if (has("billable")) body.billable = true;
  if (has("not-billable")) body.billable = false;
  if (client !== undefined) body.client = client;
  if (has("none")) body.client = false;
  if (has("clear")) body.client = null;
  const key = entryRef(args[1], date);
  if (!Object.keys(body).length) fail("usage: workstub edit <session|latest|key> [--hours N|reset] [--description \"...\"|reset] [--billable|--not-billable] [--client name|--none|--clear]");
  out(await (await book())("PATCH", `/v1/entries/${enc(key)}`, {}, body), entryLine);
}

async function add() {
  const date = flag("date", localDate(new Date())), hours = flag("hours"), description = flag("description", ""), billable = !has("not-billable");
  let name = flag("client");
  const call = await book();
  if (!name) {
    const list = (await call("GET", "/v1/clients")).clients;
    if (list.length !== 1) fail("which client? --client <name>");
    name = list[0].name;
  }
  if (hours === undefined) fail('usage: workstub add --date YYYY-MM-DD --hours N --description "..." [--client name]');
  out(await call("POST", "/v1/entries", {}, { client: name, date, hours: Number(hours), description, ...(billable ? {} : { billable: false }) }), (e) => `Added ${e.key}: ${e.date}, ${e.hours.toFixed(2)} h, ${e.client}: ${e.description}`);
}

async function remove() {
  const key = entryRef(args[1]);
  out(await (await book())("DELETE", `/v1/entries/${enc(key)}`), (r) => `Removed ${r.deleted}.`);
}

async function documents() {
  const r = await (await book())("GET", "/v1/documents");
  out(r, ({ documents: list }) => (list.length
    ? list.map((d) => `${d.made.slice(0, 10)}  ${d.client}  ${d.from} to ${d.to}  ${d.files.filter((n) => !n.endsWith(".json")).join(", ")}${d.sent ? `\n            sent to ${d.sent.to}${d.sent.cc ? `, cc ${d.sent.cc.join(", ")}` : ""} at ${d.sent.at.slice(0, 16).replace("T", " ")}` : ""}${d.approved ? `\n            approved on ${d.approved.at.slice(0, 10)}${d.approved.by ? ` by ${d.approved.by}` : ""}` : ""}`).join("\n")
    : "No documents made in the app or through the API yet."));
}

async function sync() {
  const quiet = has("quiet");
  const { sent, chats, made } = await syncNow({ log: quiet ? () => {} : console.log });
  if (quiet) return;
  console.log(sentLine(sent, chats));
  if (made) await showCode(made, process.stdin.isTTY && lines());
}
const sentLine = (sent, chats) => (sent || chats ? [sent && `Sent ${sent} session${sent === 1 ? "" : "s"} to your account.`, chats && `Kept ${chats} chat${chats === 1 ? "" : "s"}, encrypted.`].filter(Boolean).join(" ") : "Your account is up to date.");

// Answers typed one line at a time (a terminal or a pipe); null once there are no more.
function lines() {
  const rl = createInterface({ input: process.stdin, terminal: false });
  const it = rl[Symbol.asyncIterator]();
  const ask = async (q) => { process.stdout.write(q); const { value, done } = await it.next(); if (!process.stdin.isTTY) process.stdout.write("\n"); return done ? null : value.trim(); };
  ask.close = () => rl.close();
  return ask;
}

const codeFile = () => join(outRoot(), "workstub-recovery-code.txt");
// A new recovery code: shown, and offered to be saved to a file when someone is there to answer.
async function showCode(code, ask) {
  console.log(`\nRecovery code for your record key:\n\n  ${code}\n\nKeep it somewhere safe. Your other computers need it, and without it nobody, including Workstub, can read your synced records.`);
  if (!ask) return console.log(`Save it to a file: workstub key --save [file]   (${codeFile()})`);
  const a = await ask(`Save it to ${codeFile()}? [Y/n] `);
  ask.close();
  if (a != null && !/^n/i.test(a)) console.log(`Saved to ${writeRecoveryCode(codeFile())}; only you can read it.`);
}

async function key() {
  const code = flag("use"), yes = has("yes");
  if (args.includes("--save")) {
    try { return console.log(`Saved to ${writeRecoveryCode(resolve(flag("save") || codeFile()))}; only you can read it.`); } catch (e) { fail(e.message); }
  }
  if (has("new")) return newKey(yes);
  if (code) {
    try { useCode(code); } catch (e) { fail(e.message); }
    return console.log("Record key saved. Run: workstub sync");
  }
  const k = recordKey();
  if (!k) return console.log("No record key yet. It is made the first time this computer syncs (workstub sync), or entered with: workstub key --use <code>");
  console.log(`Recovery code for your record key:\n\n  ${k.code}\n\nKeep it somewhere safe. Your other computers need it, and without it nobody, including Workstub, can read your synced records.\nSave it to a file: workstub key --save [file]`);
}

// workstub key --new (Professional): starting over after losing the recovery code.
async function newKey(yes) {
  await accountToken();
  console.log(pendingReset() ? "Starting over with a new record key began on this computer and didn't finish. Running it again finishes it, with the same new key." : `Starting over with a new record key, for when the recovery code is lost:
  - Workstub deletes the encrypted records and chats your account holds now. They were
    made with the old key, and nobody can read them without its code.
  - This computer makes a new key and recovery code, and sends every session it has again
    (and its chats, if you keep them).
  - Your other computers stop syncing until you enter the new code on them
    (workstub key --use <code>); then they send what they have.
  - The records on this computer stay, and so do your account's hours, clients and settings.
If one of your computers still syncs, run workstub key there to see the code instead.`);
  const ask = yes ? null : lines();
  if (ask && (await ask("Type yes to start over: "))?.toLowerCase() !== "yes") { ask.close(); fail("Nothing changed."); }
  const { code, sent, chats } = await newRecordKey({ log: console.log });
  console.log(sentLine(sent, chats));
  await showCode(code, ask);
}

async function status() {
  const { token } = await planToken();
  const { config, ledger } = await call("GET", "/api/status", null, token);
  if (!config || !Object.keys(config.clients).length) return console.log("No clients on your account yet: workstub client add <name>, then workstub sync");
  for (const [name, c] of Object.entries(config.clients)) {
    console.log(`${name}${c.sendToClient && c.email ? ` (copies to ${c.email})` : ""}`);
    for (const doc of DOCS) {
      const kind = scheduleOf(c)[doc];
      if (kind === "off") { console.log(`  ${doc}: off`); continue; }
      const t = ledger[name]?.[doc];
      const sent = (t?.periods || []).filter((p) => p.emailed && p.emailed !== "nothing");
      // Before the first delivery run the account has no ledger yet: the first period starts when the client was added.
      const from = t?.next || c.opened;
      const next = from ? new Date(Date.parse(periodEnd(kind, periodStart(kind, new Date(from), c.opened)))) : null;
      console.log(`  ${doc}: every ${kind === "2weeks" ? "2 weeks" : kind}${sent.length ? `, last sent for ${periodName(sent.at(-1))}` : ""}${next ? `, next after ${next.toISOString().slice(0, 10)}` : ""}`);
    }
  }
}

export function verifyReport(text, list = sessions()) {
  const block = text.match(/<!-- workstub\n([\s\S]*?)\n-->/);
  if (!block) return { ok: false, problems: ["no workstub record block in this file"] };
  const entries = block[1].split("\n").map((l) => l.split(" "));
  const root = entries.find((e) => e[0] === "root")?.[1];
  const listed = entries.filter((e) => e[0] !== "root");
  const byId = new Map(list.map((s) => [s.id, s]));
  const problems = [];
  const found = [];
  for (const [id, head] of listed) {
    const s = byId.get(id);
    if (!s) { problems.push(`${id}: not in your records`); continue; }
    if (!s.chain.ok) { problems.push(`${shortId(s)}: ${s.chain.why}`); continue; }
    // A session may have grown since the report; its head then must appear earlier in its chain.
    if (s.chain.head !== head) {
      const lines = readFileSync(s.path, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
      if (!lines.some((l) => l.h === head)) { problems.push(`${shortId(s)}: changed since the report`); continue; }
    }
    found.push({ ...s, chain: { ...s.chain, head } });
  }
  if (!problems.length && rootOf(found) !== root) problems.push("root does not match the listed sessions");
  return { ok: !problems.length, problems, count: listed.length, root };
}

async function verifyInvoice(inv) {
  const text = ["<!-- workstub", ...inv.sessions.map(([id, head]) => `${id} ${head}`), `root ${inv.root}`, "-->"].join("\n");
  const local = verifyReport(text);
  const r = await check(inv, process.env.WORKSTUB_PUBLIC_KEY || PUBLIC_KEY);
  const problems = [...local.problems, ...r.problems];
  if (problems.length) { for (const p of [...new Set(problems)]) console.log(`✗ ${p}`); process.exit(1); }
  console.log(`✓ ${inv.sessions.length} records match root ${inv.root.slice(0, 12)}`);
  console.log("✓ none changed or removed since the invoice");
  if (r.stamped) console.log(`✓ stamped by Workstub at ${r.stamped}`);
}

// A timesheet, work report or invoice from Workstub Professional: checks its hidden proof.
export async function verifyDocument(file) {
  const r = await checkSeal(readFileSync(file), process.env.WORKSTUB_PUBLIC_KEY || PUBLIC_KEY);
  if (r.status === "none") { console.log("✗ no Workstub proof in this file (made with the free tool, or saved again by another program)"); process.exit(1); }
  if (r.status === "changed") { console.log("✗ this file was changed after Workstub made it"); process.exit(1); }
  const p = r.proof;
  console.log(`✓ made by Workstub on ${p.made.slice(0, 10)}, unchanged since: ${p.doc}${p.number ? ` ${p.number}` : ""} for ${p.client}`);
  const t = r.timestamp;
  if (t?.ok) console.log(`✓ independently timestamped by ${t.authority} at ${t.time.slice(0, 16).replace("T", " ")} UTC`);
  else console.log(`· no independent timestamp${t ? `: ${t.problem}` : ""}`);
  for (const l of p.lines) console.log(`  ${l.date}  ${l.session}  ${l.hours.toFixed(2)} h  recorded ${l.minutes} min${l.received ? `, record received ${l.received.slice(0, 16).replace("T", " ")} UTC` : ""}`);
}

function verify() {
  const file = args[1];
  if (file && /\.(pdf|xlsx)$/i.test(file)) return verifyDocument(file);
  if (file && /\.json$/.test(file)) return verifyInvoice(JSON.parse(readFileSync(file, "utf8")));
  if (file) {
    const r = verifyReport(readFileSync(file, "utf8"));
    if (!r.ok) { for (const p of r.problems) console.log(`✗ ${p}`); process.exit(1); }
    console.log(`✓ ${r.count} records match root ${r.root.slice(0, 12)}`);
    return console.log("✓ none changed or removed since the report");
  }
  const list = sessions();
  const bad = list.filter((s) => !s.chain.ok);
  for (const s of bad) console.log(`✗ ${shortId(s)} ${s.path}: ${s.chain.why} (line ${s.chain.at + 1})`);
  console.log(`${list.length - bad.length} of ${list.length} sessions intact`);
  if (bad.length) process.exit(1);
}

async function login() {
  const code = flag("code");
  const email = args[1];
  if (code) return console.log(`Signed in as ${await finishLogin(code)}.`);
  if (!email) {
    const a = account();
    return console.log(a.email && a.session ? `Signed in as ${a.email}.` : "Not signed in. Run: workstub login you@example.com");
  }
  await startLogin(email);
  if (!process.stdin.isTTY) return console.log(`Code sent to ${email}. Finish with: workstub login --code <6 digits>`);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const typed = await rl.question(`Code sent to ${email}. Code: `);
  rl.close();
  console.log(`Signed in as ${await finishLogin(typed.trim(), email)}.`);
}

function logout() {
  saveAccount({});
  console.log("Signed out.");
}

async function plan() {
  const a = account();
  if (!a.session) fail("Sign in first: workstub login you@example.com");
  if (has("start")) {
    saveAccount({ ...a, planAt: 0 }); // asked again after checkout
    const { url } = await call("POST", "/api/checkout", { plan: "pro", interval: "month" }, a.session);
    return console.log(`Open this to start Workstub Professional (30 days free, then your card is charged; cancel any time):\n${url}\nThen run: workstub plan`);
  }
  if (has("manage")) {
    const { url } = await call("POST", "/api/portal", null, a.session);
    return console.log(`Manage or cancel your plan:\n${url}`);
  }
  try {
    const p = await planToken({ refresh: true });
    // end: when the trial or paid period ends (exp adds a few days' grace for late renewals).
    console.log(`${a.email}: Workstub Professional, ${p.trial ? "free until" : "active until"} ${new Date(p.end ?? p.exp).toISOString().slice(0, 10)}.`);
  } catch (e) {
    // Only "no paid plan" means no plan; an expired sign-in or no connection is said as it is.
    if (!(e instanceof AccountError) || !/paid plan/.test(e.message)) throw e;
    console.log(`${a.email}: no plan. Start your 30 free days with: workstub plan --start`);
  }
}

// --- Import ------------------------------------------------------------------------------------
const plural = (n, word, many = word + "s") => `${n} ${n === 1 ? word : many}`;
// Questions are asked in a terminal (or with WORKSTUB_TTY=1, answers piped one per line).
const interactive = () => process.stdin.isTTY || process.env.WORKSTUB_TTY === "1";
const tilde = (p) => { const h = process.env.HOME; return h && (p === h || p.startsWith(h + "/")) ? "~" + p.slice(h.length) : p; };

async function importCmd() {
  const since = flag("since"), agent = flag("agent"), dryRun = has("dry-run");
  if (agent !== undefined && !AGENTS.includes(agent)) fail(`--agent is ${AGENTS.join(" or ")}`);
  if (since !== undefined && (!/^\d{4}-\d\d-\d\d$/.test(since) || isNaN(Date.parse(since)))) fail("--since takes a date like 2026-11-01");
  const tty = process.stderr.isTTY;
  const r = await importSessions({ since, agent, dryRun, progress: (i, n) => tty && n > 1 && process.stderr.write(`\rReading transcripts ${i + 1}/${n}...`) });
  if (tty) process.stderr.write("\r\x1b[K");
  const { imported: got, skipped, failed } = r;
  const why = [skipped.recorded && `${skipped.recorded} already recorded`, skipped.recent && `${skipped.recent} still in progress (run this again once ${skipped.recent === 1 ? "it's" : "they're"} done)`, skipped.before && `${skipped.before} before ${since}`, skipped.empty && `${skipped.empty} with no work in ${skipped.empty === 1 ? "it" : "them"}`].filter(Boolean);
  if (asJson) return console.log(JSON.stringify({ dryRun, imported: got.map(({ cwd, ...s }) => ({ ...s, active: Math.round((s.active / 36e5) * 100) / 100 })), skipped, failed: failed.length }, null, 2));
  if (got.length) {
    const by = AGENTS.map((a) => [a, got.filter((s) => s.agent === a).length]).filter(([, n]) => n).map(([a, n]) => `${a} ${n}`).join(", ");
    const sorted = [...got].sort((a, b) => a.start.localeCompare(b.start));
    const total = got.reduce((a, s) => a + s.active, 0);
    console.log(`${dryRun ? "Would import" : "Imported"} ${plural(got.length, "session")} (${by}), ${day(sorted[0].start)} to ${day(sorted.at(-1).end)}, ${fmtDur(total)} active.${dryRun ? "" : " They show as imported in workstub log and the app."}`);
    if (dryRun) for (const s of sorted) console.log(`  ${day(s.start)}  ${s.agent.padEnd(11)}  ${fmtDur(s.active).padStart(7)}  ${plural(s.tools, "tool call")}, ${plural(s.files, "file")}`);
  } else console.log("Nothing to import.");
  if (why.length) console.log(`Skipped: ${why.join(", ")}.`);
  // Transcript paths name folders: shown in a terminal, not to an agent running this.
  if (failed.length) console.log(`Couldn't read ${plural(failed.length, "transcript")}${tty ? `:\n${failed.map((f) => `  ${f.path} (${f.why})`).join("\n")}` : "."}`);
  if (!dryRun) await askFolders();
}

// Who the imported work is for, once per folder: the imported sessions nobody chose for yet, and
// that no earlier choice in their folder covers. Folders are shown only in a terminal.
async function askFolders() {
  const who = whoFor();
  const open = sessions().filter((s) => s.imported && s.cwd && who(s).client === null);
  if (!open.length) return;
  const folders = new Map();
  for (const s of open) folders.set(s.cwd, [...(folders.get(s.cwd) || []), s]);
  if (!interactive()) {
    const n = open.length;
    return console.log(`${plural(n, "imported session")} in ${plural(folders.size, "folder")} ${n === 1 ? "isn't" : "aren't"} assigned to a client yet. To choose once per folder, run workstub import in a terminal, or workstub assign <session> <client>.`);
  }
  const rl = createInterface({ input: process.stdin, terminal: false });
  const lines = rl[Symbol.asyncIterator]();
  const all = clients();
  let chosen = assignments();
  try {
    for (const [cwd, list] of [...folders].sort(([a], [b]) => a.localeCompare(b))) {
      const names = Object.keys(all);
      process.stdout.write(`${tilde(cwd)}: ${plural(list.length, "session")}, ${fmtDur(list.reduce((a, s) => a + s.active, 0))}. Who is it for? ${names.length ? names.join(", ") + ", or a" : "A"} new name (Enter: leave unassigned): `);
      const { value, done } = await lines.next();
      if (!done && !process.stdin.isTTY) process.stdout.write("\n");
      const answer = (value || "").trim();
      if (done || !answer) { if (done) break; continue; }
      let client;
      try { client = clientName(answer); } catch (e) { if (e instanceof Invalid) { console.log(e.message); continue; } throw e; }
      if (!all[client]) { all[client] = { opened: new Date().toISOString() }; saveClients(all); console.log(`Added client ${client}.`); }
      const at = new Date().toISOString();
      for (const s of list) chosen = choose(chosen, s.id, placeOf(s.cwd), client, at);
      saveAssignments(chosen);
      console.log(`${plural(list.length, "session")} for ${client}.`);
    }
  } finally { rl.close(); }
}

const commands = { import: importCmd, earnings: earningsCmd, log, client, assign: assignCmd, setup, summary, hours, entries: entriesCmd, edit, add, remove, documents, make: makeCmd, sync, key, status, verify, login, logout, plan };

if (import.meta.main || import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("workstub.mjs") || process.argv[1]?.endsWith("/workstub")) {
  const cmd = commands[args[0]];
  if (!cmd) { console.log(HELP); process.exit(args[0] && !["help", "-h", "--help"].includes(args[0]) ? 1 : 0); }
  Promise.resolve(cmd()).catch((e) => fail(e instanceof AccountError ? e.message : e.stack || e.message));
}
