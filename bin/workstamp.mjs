#!/usr/bin/env node
// workstamp: your coding sessions, ready to invoice. Recording, exports and checks run offline;
// scheduled delivery, stamps and email come with Workstamp Professional.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { home } from "../lib/store.mjs";
import { placeOf, rootOf, sessions, shortId } from "../lib/sessions.mjs";
import { adjustments, assignFolders, assignments, clients, firstLine, profile, saveAdjustments, saveAssignments, saveClients, saveProfile, summaryOf, summaryPath } from "../lib/clients.mjs";
import { Invalid, applyPatch, assign as choose, clientFor, clientName, learned, parseClient } from "../lib/book.mjs";
import { DOCS, SCHEDULES, entries, entryKey, periodEnd, periodStart, workText } from "../lib/deliver.mjs";
import { make, periodName, resolvePeriod } from "../lib/run.mjs";
import { scheduleOf } from "../lib/paperwork.mjs";
import { sync as syncNow } from "../lib/sync.mjs";
import { recordKey, useRecoveryCode } from "../lib/keys.mjs";
import { AccountError, account, call, finishLogin, planToken, saveAccount, startLogin } from "../lib/account.mjs";
import { PUBLIC_KEY } from "../lib/tokens.mjs";
import { check } from "../site/invoice-view.js";
import { checkSeal } from "../site/seal.js";

const HELP = `workstamp: your coding sessions, ready to invoice

Set up once:
  workstamp setup --from "Your business" [--currency CAD] [--due-days 15]
  workstamp client add <name> [--rate 110] [--email billing@client.com] [--send-to-client]
                       [--timesheet week] [--report month] [--invoice month]   (week, 2weeks, month, off)
                       [--cc a@client.com,b@client.com] [--contact "Jane Roy"] [--due-days 30]
                       [--notes "PO 4471"] [--locale fr-CA]   documents in en, fr or es; "" clears
  workstamp client <name> [same options]      change a client
  workstamp client                            list clients and their schedules

Who a session is for: your coding agent asks when a session starts in a new folder. Sessions in a
folder where you always chose the same client get that client automatically (auto).
  workstamp assign <session|latest> <client>  a new name adds the client
  workstamp assign <session|latest> --none    not client work
  workstamp assign <session|latest> --clear   forget your choice

See and change your work in the browser:
  workstamp app [--port 8080] [--no-open]

Every day:
  workstamp log [--client name|none] [--since 2026-12-01]   none: unassigned
  workstamp summary <session|latest> [text]   what a session was about, in your words
  workstamp hours <client> [--period current|last|2026-12-01]
  workstamp hours <client> <session> <date> <hours|reset>    change billable hours

Documents (by hand, any time):
  workstamp make <client> <timesheet|report|invoice|all> [--period current|last|2026-12-01]
                 [--email] [--to-client]
  workstamp verify [invoice.json|file.pdf|file.xlsx]   check records, an invoice against them, or a
                                              Professional document's proof

Workstamp Professional (30 days free):
  workstamp login [email]                     sign in with a code sent by email
  workstamp plan [--start] [--manage]
  workstamp status                            what's been delivered and what's next
  workstamp sync                              send new work to your account (runs by itself)
  workstamp key [--use <recovery code>]       your record key's recovery code, or use it here
  workstamp logout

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
const fail = (msg) => { process.stderr.write(`workstamp: ${msg}\n`); process.exit(1); };
const fmtDur = (ms) => { const m = Math.round(ms / 60000); return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`; };
const day = (iso) => new Date(iso).toLocaleDateString("en-CA", { month: "short", day: "2-digit" });

// Who each session is for (lib/book.mjs: clientFor): { client: name | false | null, clientHow }.
function whoFor() {
  clients(); // moves clients from folders to choices, once
  const chosen = assignments(), known = learned(chosen);
  return (s) => clientFor(s.id, placeOf(s.cwd), chosen, known);
}
const label = ({ client, clientHow }) => (client ? client : client === false ? "not client" : "unassigned") + (clientHow === "auto" ? " (auto)" : "");

function pick({ client, since, until }) {
  const who = whoFor();
  return sessions({ since, until }).filter((s) => !client || who(s).client === (client === "none" ? null : client));
}

function log() {
  const list = pick({ client: flag("client"), since: flag("since"), until: flag("until") });
  if (!list.length) return console.log("No sessions recorded yet. Use your coding agent with the plugin installed, then run this again.");
  const who = whoFor();
  const rows = list.map((s) => [day(s.start), shortId(s), s.agent, fmtDur(s.active), label(who(s)), s.chain.ok ? "" : "BROKEN ", firstLine(summaryOf(s)) || `${s.tools} tool calls, ${s.files.length} files`]);
  const w = [6, 8, 11, 7, 17];
  console.log(["DATE", "SESSION", "AGENT", "ACTIVE", "CLIENT"].map((h, i) => h.padEnd(w[i])).join("  ") + "  SUMMARY");
  for (const r of rows) console.log(r.slice(0, 5).map((c, i) => String(c).padEnd(w[i])).join("  ") + "  " + r[5] + r[6]);
  const total = list.reduce((a, s) => a + s.active, 0);
  console.log(`${list.length} sessions · ${fmtDur(total)} active · root ${rootOf(list).slice(0, 12)}`);
}

function setup() {
  const p = profile();
  const from = flag("from"), currency = flag("currency"), dueDays = flag("due-days");
  const next = { ...p, ...(from ? { from } : {}), ...(currency ? { currency: currency.toUpperCase() } : {}), ...(dueDays ? { dueDays: Number(dueDays) } : {}) };
  saveProfile(next);
  console.log(`${next.from || "(no business name: workstamp setup --from \"Your business\")"} · ${next.currency || "CAD"} · invoices due in ${next.dueDays ?? 15} days`);
}

// The client's details checked like the API does (lib/book.mjs: parseClient); "" clears one.
function clientDetails() {
  const body = {};
  const set = (key, v) => { if (v !== undefined) body[key] = v === "" ? null : v; };
  set("email", flag("email"));
  set("contact", flag("contact"));
  set("notes", flag("notes"));
  set("locale", flag("locale"));
  const cc = flag("cc"), days = flag("due-days");
  set("cc", cc && cc.split(",").map((e) => e.trim()).filter(Boolean));
  set("paymentTermsDays", days && Number(days));
  try { const { paymentTermsDays, ...p } = parseClient(body); return { ...p, ...(paymentTermsDays !== undefined ? { dueDays: paymentTermsDays } : {}) }; } catch (e) { if (e instanceof Invalid) fail(e.message); throw e; }
}

function clientOptions(c) {
  const rate = flag("rate"), currency = flag("currency");
  const details = clientDetails();
  const schedule = { ...c.schedule };
  for (const doc of DOCS) {
    const v = flag(doc);
    if (v === undefined) continue;
    if (!SCHEDULES.includes(v)) fail(`--${doc} is one of ${SCHEDULES.join(", ")}`);
    schedule[doc] = v;
  }
  const out = applyPatch({ ...c, schedule }, details);
  if (rate !== undefined) out.rate = Number(rate) || undefined;
  if (currency) out.currency = currency.toUpperCase();
  if (has("send-to-client")) out.sendToClient = true;
  if (has("contractor-only")) out.sendToClient = false;
  if (out.sendToClient && !out.email) fail("--send-to-client needs the client's email: --email billing@client.com");
  return out;
}

function describe(name, c) {
  const s = scheduleOf(c);
  const when = DOCS.map((d) => `${d} ${s[d] === "2weeks" ? "every 2 weeks" : s[d] === "off" ? "off" : "every " + s[d]}`).join(", ");
  const more = [c.contact && `attn ${c.contact}`, c.cc?.length && `cc ${c.cc.join(", ")}`, c.dueDays != null && `due in ${c.dueDays} days`, c.locale].filter(Boolean).join(" · ");
  return `${name}${c.rate ? `  ${c.rate}/h` : ""}\n  ${when}\n  to you${c.sendToClient ? ` and to ${c.email} after 48 hours` : c.email ? ` (client: ${c.email})` : ""}${more ? `\n  ${more}` : ""}`;
}

function client() {
  const all = clients();
  const [sub, name, folder] = args.slice(1);
  if (sub === "add") {
    if (!name || name.startsWith("--")) fail("usage: workstamp client add <name> [--rate 110] [--email billing@client.com]");
    all[name] = clientOptions(all[name] || { opened: new Date().toISOString() });
    saveClients(all);
    // Older versions took a folder: its sessions become this client's.
    if (folder && !folder.startsWith("--")) { const n = assignFolders([[name, resolve(folder)]]); console.log(`${n} session${n === 1 ? "" : "s"} in ${resolve(folder)} now for ${name}.`); }
    return console.log(describe(name, all[name]));
  }
  if (sub && sub !== "list") {
    if (!all[sub]) fail(`no client ${sub}: workstamp client add ${sub}`);
    all[sub] = clientOptions(all[sub]);
    saveClients(all);
    return console.log(describe(sub, all[sub]));
  }
  for (const [n, c] of Object.entries(all)) console.log(describe(n, c));
  if (!Object.keys(all).length) console.log("No clients yet: workstamp client add <name>");
}

// Who a session is for: a client (added if new), not client work (--none), or back to what was
// learned for its folder (--clear).
function assignCmd() {
  const none = has("none"), clear = has("clear");
  const ref = args[1], name = args.slice(2).join(" ").trim();
  if (!ref || (!none && !clear && !name)) fail("usage: workstamp assign <session|latest> <client> | --none | --clear");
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
  if (!ref) fail("usage: workstamp summary <session|latest> [text]");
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
    "Check with `workstamp verify <this file>`. It confirms these records have not changed since this report was written and that the report lists exactly them. It does not show whether the work was correct, the hours justified, or that all work was recorded.",
    "",
    "<!-- workstamp",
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
  if (!name) fail("usage: workstamp report --client <name> [--since d] [--until d] [--out file]");
  const out = flag("out", `${name}-${new Date().toISOString().slice(0, 7)}.md`);
  const list = pick({ client: name, since: flag("since"), until: flag("until") });
  if (!list.length) fail(`no sessions for ${name} in that period`);
  const broken = list.filter((s) => !s.chain.ok);
  if (broken.length) fail(`${broken.length} session(s) fail their chain check; run workstamp verify`);
  const { md, csv, total } = buildReport({ name, rate: clients()[name]?.rate, list });
  writeFileSync(out, md);
  writeFileSync(out.replace(/\.md$/, "") + ".csv", csv);
  console.log(`wrote ${out} and ${out.replace(/\.md$/, "")}.csv (${list.length} sessions, ${total} h)`);
}

function hours() {
  const spec = flag("period", "current");
  const [name, ref, date, value] = args.slice(1);
  const all = clients();
  if (!name || !all[name]) fail("usage: workstamp hours <client> [--period current|last|2026-12-01]");
  const adj = adjustments();
  if (ref) {
    const s = sessions().find((x) => shortId(x) === ref || x.id === ref);
    if (!s || !/^\d{4}-\d\d-\d\d$/.test(date || "") || value === undefined) fail("usage: workstamp hours <client> <session> <YYYY-MM-DD> <hours|reset>");
    const key = entryKey(s.id, date);
    if (value === "reset") delete adj[key];
    else { const h = Number(value); if (!(h >= 0 && h <= 24)) fail("hours must be between 0 and 24"); adj[key] = h; }
    saveAdjustments(adj);
    return console.log(`${shortId(s)} on ${date}: ${value === "reset" ? "back to recorded time" : `${adj[key]} billable hours`}`);
  }
  const period = resolvePeriod(all[name], "invoice", spec);
  const who = whoFor();
  const list = entries(sessions().filter((s) => who(s).client === name), period.from, period.until, adj, summaryOf);
  console.log(`${name}, ${periodName(period)}${period.partial ? " (so far)" : ""}`);
  if (!list.length) return console.log("No work recorded in this period.");
  console.log("DATE        SESSION   RECORDED  BILLABLE  WORK");
  for (const e of list) console.log(`${e.date}  ${e.short}  ${fmtDur(e.recorded).padStart(8)}  ${e.billable.toFixed(2).padStart(8)}${e.adjusted ? "*" : " "} ${workText(e)}`);
  const b = list.reduce((a, e) => a + e.billable, 0);
  console.log(`${list.length} entries · ${b.toFixed(2)} billable hours${all[name].rate ? ` · ${(b * all[name].rate).toFixed(2)}` : ""}${list.some((e) => e.adjusted) ? " · * changed by you" : ""}`);
  console.log("Change one: workstamp hours " + name + " <session> <date> <hours>");
}

async function makeCmd() {
  const spec = flag("period", "current"), email = has("email"), toClient = has("to-client");
  const [name, doc] = args.slice(1);
  const all = clients();
  if (!name || !all[name] || ![...DOCS, "all"].includes(doc)) fail("usage: workstamp make <client> <timesheet|report|invoice|all> [--period current|last|2026-12-01] [--email] [--to-client]");
  for (const d of doc === "all" ? DOCS : [doc]) await make(name, d, spec, { email, toClient });
}

async function sync() {
  const quiet = has("quiet");
  const { sent } = await syncNow({ log: quiet ? () => {} : console.log });
  if (!quiet) console.log(sent ? `Sent ${sent} session${sent === 1 ? "" : "s"} to your account.` : "Your account is up to date.");
}

function key() {
  const code = flag("use");
  if (code) {
    try { useRecoveryCode(code); } catch (e) { fail(e.message); }
    return console.log("Record key saved. Run: workstamp sync");
  }
  const k = recordKey();
  if (!k) return console.log("No record key yet. It is made the first time this computer syncs (workstamp sync), or entered with: workstamp key --use <code>");
  console.log(`Recovery code for your record key:\n\n  ${k.code}\n\nKeep it somewhere safe. Your other computers need it, and without it nobody, including Workstamp, can read your synced records.`);
}

async function status() {
  const { token } = await planToken();
  const { config, ledger } = await call("GET", "/api/status", null, token);
  if (!config || !Object.keys(config.clients).length) return console.log("No clients on your account yet: workstamp client add <name>, then workstamp sync");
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
  const block = text.match(/<!-- workstamp\n([\s\S]*?)\n-->/);
  if (!block) return { ok: false, problems: ["no workstamp record block in this file"] };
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
  const text = ["<!-- workstamp", ...inv.sessions.map(([id, head]) => `${id} ${head}`), `root ${inv.root}`, "-->"].join("\n");
  const local = verifyReport(text);
  const r = await check(inv, process.env.WORKSTAMP_PUBLIC_KEY || PUBLIC_KEY);
  const problems = [...local.problems, ...r.problems];
  if (problems.length) { for (const p of [...new Set(problems)]) console.log(`✗ ${p}`); process.exit(1); }
  console.log(`✓ ${inv.sessions.length} records match root ${inv.root.slice(0, 12)}`);
  console.log("✓ none changed or removed since the invoice");
  if (r.stamped) console.log(`✓ stamped by Workstamp at ${r.stamped}`);
}

// A timesheet, work report or invoice from Workstamp Professional: checks its hidden proof.
export async function verifyDocument(file) {
  const r = await checkSeal(readFileSync(file), process.env.WORKSTAMP_PUBLIC_KEY || PUBLIC_KEY);
  if (r.status === "none") { console.log("✗ no Workstamp proof in this file (made with the free tool, or saved again by another program)"); process.exit(1); }
  if (r.status === "changed") { console.log("✗ this file was changed after Workstamp made it"); process.exit(1); }
  const p = r.proof;
  console.log(`✓ made by Workstamp on ${p.made.slice(0, 10)}, unchanged since: ${p.doc}${p.number ? ` ${p.number}` : ""} for ${p.client}`);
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
    return console.log(a.email && a.session ? `Signed in as ${a.email}.` : "Not signed in. Run: workstamp login you@example.com");
  }
  await startLogin(email);
  if (!process.stdin.isTTY) return console.log(`Code sent to ${email}. Finish with: workstamp login --code <6 digits>`);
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
  if (!a.session) fail("Sign in first: workstamp login you@example.com");
  if (has("start")) {
    const { url } = await call("POST", "/api/checkout", { plan: "pro", interval: "month" }, a.session);
    return console.log(`Open this to start Workstamp Professional (30 days free, then your card is charged; cancel any time):\n${url}\nThen run: workstamp plan`);
  }
  if (has("manage")) {
    const { url } = await call("POST", "/api/portal", null, a.session);
    return console.log(`Manage or cancel your plan:\n${url}`);
  }
  try {
    const p = await planToken({ refresh: true });
    // end: when the trial or paid period ends (exp adds a few days' grace for late renewals).
    console.log(`${a.email}: Workstamp Professional, ${p.trial ? "free until" : "active until"} ${new Date(p.end ?? p.exp).toISOString().slice(0, 10)}.`);
  } catch (e) {
    // Only "no paid plan" means no plan; an expired sign-in or no connection is said as it is.
    if (!(e instanceof AccountError) || !/paid plan/.test(e.message)) throw e;
    console.log(`${a.email}: no plan. Start your 30 free days with: workstamp plan --start`);
  }
}

// The app in your browser, on this computer's records (Professional: workstamp.dev/app).
async function app() {
  const { startApp } = await import("../lib/app-server.mjs");
  const { url } = await startApp({ port: Number(flag("port", "0")) });
  console.log(`Workstamp is open at ${url}\nKeep this running while you use it; Ctrl+C to stop.`);
  if (!has("no-open")) {
    const { spawn } = await import("node:child_process");
    const [cmd, ...pre] = process.platform === "darwin" ? ["open"] : process.platform === "win32" ? ["cmd", "/c", "start", ""] : ["xdg-open"];
    try { spawn(cmd, [...pre, url], { stdio: "ignore", detached: true }).on("error", () => {}).unref(); } catch {}
  }
  await new Promise(() => {});
}

const commands = { log, client, assign: assignCmd, setup, summary, hours, make: makeCmd, sync, key, status, verify, login, logout, plan, app };

if (import.meta.main || import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("workstamp.mjs") || process.argv[1]?.endsWith("/workstamp")) {
  const cmd = commands[args[0]];
  if (!cmd) { console.log(HELP); process.exit(args[0] && !["help", "-h", "--help"].includes(args[0]) ? 1 : 0); }
  Promise.resolve(cmd()).catch((e) => fail(e instanceof AccountError ? e.message : e.stack || e.message));
}
