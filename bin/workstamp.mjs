#!/usr/bin/env node
// workstamp: read your local records. Everything here runs offline.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { home, readJson, writeJson } from "../lib/store.mjs";
import { rootOf, sessions, shortId } from "../lib/sessions.mjs";
import { AccountError, account, apiBase, call, finishLogin, planToken, saveAccount, shareLink, stampRoot, startLogin } from "../lib/account.mjs";
import { PUBLIC_KEY, readToken } from "../lib/tokens.mjs";
import { check, docHash, render, STYLE } from "../site/invoice-view.js";
import { createInterface } from "node:readline/promises";

const HELP = `workstamp: your coding sessions, ready to invoice

  workstamp log [--since 2026-12-01] [--client name]   list recorded sessions
  workstamp client add <name> <path> [--rate 110]      sessions under <path> belong to <name>
  workstamp client list
  workstamp summary <session|latest> [text]            show or set a session's summary
  workstamp report --client <name> [--since d] [--until d] [--out file]
                                                       write a Markdown report and CSV
  workstamp verify [report.md|invoice.html]           check records, or a report or invoice against them

Paid plans:
  workstamp login [email] [--code 123456]              sign in with a code sent by email
  workstamp plan [--buy solo|team] [--yearly] [--seats N] [--manage]
  workstamp invoice --client <name> [--since d] [--until d] [--from "Your name"]
                    [--number 2026-0001] [--due-days 15] [--currency CAD] [--link]
                                                       a client-ready invoice, stamped; --link shares it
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
const fail = (msg) => { process.stderr.write(`workstamp: ${msg}\n`); process.exit(1); };

const clientsPath = () => join(home(), "clients.json");
const summaryPath = (id) => join(home(), "summaries", `${id}.md`);
const clients = () => readJson(clientsPath(), {});

export function clientOf(cwd, all = clients()) {
  if (!cwd) return null;
  let best = null;
  for (const [name, c] of Object.entries(all)) {
    for (const p of c.paths) {
      if ((cwd === p || cwd.startsWith(p.endsWith("/") ? p : p + "/")) && (!best || p.length > best.len)) best = { name, len: p.length };
    }
  }
  return best?.name ?? null;
}

const fmtDur = (ms) => { const m = Math.round(ms / 60000); return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`; };
const day = (iso) => new Date(iso).toLocaleDateString("en-CA", { month: "short", day: "2-digit" });
const summaryOf = (s) => { try { return readFileSync(summaryPath(s.id), "utf8").trim(); } catch { return ""; } };
const firstLine = (t) => t.split("\n")[0];
const hours = (ms) => Math.round((ms / 3_600_000) * 4) / 4; // quarter hours

function pick({ client, since, until }) {
  const all = clients();
  return sessions({ since, until }).filter((s) => !client || clientOf(s.cwd, all) === client);
}

function log() {
  const list = pick({ client: flag("client"), since: flag("since"), until: flag("until") });
  if (!list.length) return console.log("No sessions recorded yet. Use your coding agent with the plugin installed, then run this again.");
  const all = clients();
  const rows = list.map((s) => [day(s.start), shortId(s), s.agent, fmtDur(s.active), clientOf(s.cwd, all) || "-", s.chain.ok ? "" : "BROKEN ", firstLine(summaryOf(s)) || `${s.tools} tool calls, ${s.files.length} files`]);
  const w = [6, 8, 11, 7, 10];
  console.log(["DATE", "SESSION", "AGENT", "ACTIVE", "CLIENT"].map((h, i) => h.padEnd(w[i])).join("  ") + "  SUMMARY");
  for (const r of rows) console.log(r.slice(0, 5).map((c, i) => String(c).padEnd(w[i])).join("  ") + "  " + r[5] + r[6]);
  const total = list.reduce((a, s) => a + s.active, 0);
  console.log(`${list.length} sessions · ${fmtDur(total)} active · root ${rootOf(list).slice(0, 12)}`);
}

function client() {
  const [sub, name, path] = args.slice(1);
  const all = clients();
  if (sub === "add") {
    if (!name || !path) fail("usage: workstamp client add <name> <path> [--rate 110]");
    const rate = Number(flag("rate", all[name]?.rate ?? 0)) || undefined;
    const c = all[name] || { paths: [] };
    all[name] = { ...c, paths: [...new Set([...c.paths, resolve(path)])], ...(rate ? { rate } : {}) };
    writeJson(clientsPath(), all);
    return console.log(`${name}: ${all[name].paths.join(", ")}${rate ? ` at ${rate}/h` : ""}`);
  }
  for (const [n, c] of Object.entries(all)) console.log(`${n}  ${c.paths.join(", ")}${c.rate ? `  ${c.rate}/h` : ""}`);
  if (!Object.keys(all).length) console.log("No clients yet: workstamp client add <name> <path>");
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

async function verifyInvoice(html) {
  const m = html.match(/<script type="application\/json" id="workstamp">([\s\S]*?)<\/script>/);
  if (!m) fail("no workstamp record in this file");
  const inv = JSON.parse(m[1]);
  const text = ["<!-- workstamp", ...inv.sessions.map(([id, head]) => `${id} ${head}`), `root ${inv.root}`, "-->"].join("\n");
  const local = verifyReport(text);
  const r = await check(inv, process.env.WORKSTAMP_PUBLIC_KEY || PUBLIC_KEY);
  const problems = [...local.problems, ...r.problems];
  if (problems.length) { for (const p of [...new Set(problems)]) console.log(`✗ ${p}`); process.exit(1); }
  console.log(`✓ ${inv.sessions.length} records match root ${inv.root.slice(0, 12)}`);
  console.log("✓ none changed or removed since the invoice");
  if (r.stamped) console.log(`✓ stamped by Workstamp at ${r.stamped}`);
}

function verify() {
  const file = args[1];
  if (file && /\.html?$/.test(file)) return verifyInvoice(readFileSync(file, "utf8"));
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

const profilePath = () => join(home(), "profile.json");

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
  const buy = flag("buy");
  const seats = flag("seats", "1");
  const yearly = args.includes("--yearly");
  if (buy) {
    const { url } = await call("POST", "/api/checkout", { plan: buy, interval: yearly ? "year" : "month", variant: "a", seats }, a.session);
    return console.log(`Open this to pay with Stripe:\n${url}\nThen run: workstamp plan`);
  }
  if (args.includes("--manage")) {
    const { url } = await call("POST", "/api/portal", null, a.session);
    return console.log(`Manage or cancel your plan:\n${url}`);
  }
  try {
    const p = await planToken({ refresh: true });
    console.log(`${a.email}: ${p.plan === "team" ? `Team, ${p.seats} seat${p.seats > 1 ? "s" : ""}` : "Solo"}, active until ${new Date(p.exp).toISOString().slice(0, 10)}.`);
  } catch (e) {
    if (!(e instanceof AccountError)) throw e;
    console.log(`${a.email}: no paid plan. Upgrade with: workstamp plan --buy solo   (or team, --yearly)`);
  }
}

export function buildInvoice({ name, rate, list, from, number, dueDays = 15, currency = "CAD", issued = new Date() }) {
  const lines = list.map((s) => {
    const text = summaryOf(s);
    const h = hours(s.active);
    return { date: s.start.slice(0, 10), session: shortId(s), hours: h, amount: rate ? Math.round(h * rate * 100) / 100 : null, text: firstLine(text) || `${s.tools} tool calls across ${s.files.length} files`, detail: text.split("\n").slice(1).join(" ").trim() || undefined };
  });
  const iso = (d) => d.toISOString().slice(0, 10);
  const total = rate ? Math.round(lines.reduce((a, l) => a + l.amount, 0) * 100) / 100 : null;
  return {
    v: 1, number, issued: iso(issued), due: iso(new Date(issued.getTime() + dueDays * 864e5)), currency,
    from, to: { name }, period: `Work from ${day(list[0].start)} to ${day(list.at(-1).end)}`,
    lines, total, sessions: list.map((s) => [s.id, s.chain.head]), root: rootOf(list),
  };
}

export const invoiceHtml = (inv) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Invoice ${inv.number.replace(/[<>&]/g, "")}</title>
<link href="https://fonts.googleapis.com/css2?family=Schibsted+Grotesk:wght@800;900&family=Inter:wght@400;500&display=swap" rel="stylesheet">
<style>body{margin:0;padding:32px 16px;background:#f4f3ef}${STYLE}</style></head>
<body>${render(inv)}
<script type="application/json" id="workstamp">${JSON.stringify(inv).replace(/</g, "\\u003c")}</script>
</body></html>
`;

async function invoice() {
  const name = flag("client");
  if (!name) fail("usage: workstamp invoice --client <name> [--since d] [--until d] [--from \"Your name\"] [--link]");
  const profile = readJson(profilePath(), {});
  const from = flag("from") ?? profile.from;
  if (!from) fail('Add your business name once: workstamp invoice --client ' + name + ' --from "Your name"');
  const list = pick({ client: name, since: flag("since"), until: flag("until") });
  if (!list.length) fail(`no sessions for ${name} in that period`);
  const broken = list.filter((s) => !s.chain.ok);
  if (broken.length) fail(`${broken.length} session(s) fail their chain check; run workstamp verify`);
  await planToken();
  const seq = (profile.seq || 0) + 1;
  const number = flag("number") ?? `${new Date().getFullYear()}-${String(seq).padStart(4, "0")}`;
  const inv = buildInvoice({ name, rate: clients()[name]?.rate, list, from: { name: from, email: account().email }, number, dueDays: Number(flag("due-days", 15)), currency: flag("currency", profile.currency || "CAD") });
  inv.receipt = await stampRoot(inv.root, list.length, await docHash(inv));
  const share = args.includes("--link");
  const out = flag("out", `invoice-${number}.html`);
  writeFileSync(out, invoiceHtml(inv));
  writeJson(profilePath(), { ...profile, from, seq: flag("number") ? profile.seq || 0 : seq });
  console.log(`wrote ${out}: ${list.length} sessions, ${inv.lines.reduce((a, l) => a + l.hours, 0)} h${inv.total != null ? `, ${inv.currency} ${inv.total.toFixed(2)}` : " (no rate set: workstamp client add " + name + " <path> --rate N)"}`);
  if (share) console.log(`client link: ${await shareLink(inv)}`);
}

const commands = { log, client, summary, report, verify, login, logout, plan, invoice };
if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("/workstamp")) {
  const cmd = commands[args[0]];
  if (!cmd) { console.log(HELP); process.exit(args[0] && !["help", "-h", "--help"].includes(args[0]) ? 1 : 0); }
  Promise.resolve(cmd()).catch((e) => fail(e instanceof AccountError ? e.message : e.stack || e.message));
}
