// Workstub Professional, end to end: the helper records and syncs, the account (API, MCP, app)
// holds the book, and the server makes, delivers and proves the documents.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { checkSeal } from "../../site/seal.js";
import { accountApi, closeBrowser, page, planTokenOf, sessionOf, signIn, startPlan, siteSessionOf, startServer, user } from "./harness.mjs";

let server;
before(async () => { server = await startServer(); });
after(async () => { server.stop(); await closeBrowser(); });

const HOUR = 3600e3, DAY = 24 * HOUR;
const sent = async (to) => (await server.fake("/fake/sent?to=" + encodeURIComponent(to))).json();
const lastMail = async (to) => (await server.fake("/fake/mail?to=" + encodeURIComponent(to))).json();
// Moves everyone's clock to the next given weekday (0 Sunday) at the given local hour.
async function moveTo(weekday, hour) {
  const now = server.now(), d = new Date(now);
  d.setHours(hour, 0, 0, 0);
  d.setDate(d.getDate() + (((weekday - d.getDay() + 7) % 7) || 7));
  await server.advance(d - now);
}
const iso = (d) => d.toLocaleDateString("en-CA");
// The Monday-to-Sunday week of a day, as dates.
const weekOf = (d) => { const m = new Date(d); m.setDate(m.getDate() - ((m.getDay() + 6) % 7)); const s = new Date(m); s.setDate(s.getDate() + 6); return { from: iso(m), to: iso(s) }; };
// Text of every XML part of an .xlsx (a zip), to read a timesheet the way a spreadsheet app would.
const xlsxText = (file) => execFileSync("unzip", ["-p", file], { encoding: "utf8" });
const recoveryCode = (out) => /([0-9A-Z]{4}(?:-[0-9A-Z]{4}){12})/.exec(out)?.[1];
// workstub key, run as an agent runs it (not in a terminal): the code is saved to a file only the
// user can read, never printed.
const codeIn = (u) => {
  const r = u.ws("key");
  assert.equal(recoveryCode(r.out), undefined, "printed: " + r.out);
  assert.match(r.out, /saved in .*recovery-code\.txt/);
  return recoveryCode(readFileSync(u.codeFile, "utf8"));
};
const ok = async (r) => { const x = await r; assert.equal(x.status, 200, JSON.stringify(x.body)); return x.body; };
// Documents made by the account, written to the user's folder like a download.
async function make(api, u, body) {
  const out = await ok(api("POST", "/v1/documents", body));
  return { ...out, paths: out.files.map((f) => { const p = join(u.dir, f.name); writeFileSync(p, Buffer.from(f.data, "base64")); return p; }) };
}

test("a freelancer records work, syncs on a free account, starts Professional, gets the cycle's documents by email, can't change invoiced work, and resends them", async () => {
  await moveTo(3, 15); // a Wednesday afternoon: the work below falls inside this week
  const firstWeek = weekOf(server.now());
  const u = user(server);
  const app = u.work("northwind/app");
  const t = server.now().getTime();
  u.record({ id: "s1", cwd: app, start: t - 4 * HOUR, minutes: 60, files: ["src/secret-pricing.ts"] });
  u.record({ id: "s2", cwd: app, start: t - 2.5 * HOUR, minutes: 45 }); // runs `npm test`
  const personal = u.work("dotfiles");
  u.record({ id: "s3", cwd: personal, start: t - 1 * HOUR, minutes: 20, files: ["zshrc"] }); // never assigned
  // The recorder asked who s1 is for; the agent answered with the helper, and made a rule for the
  // folder when asked. s2, in the same folder, follows.
  assert.match(u.ws("assign", "claude-code-s1", "northwind").out, /Added client northwind[\s\S]*: northwind$/m);
  assert.match(u.ws("assign", "--folder", "northwind", "--cwd", app).out, /This folder: northwind$/m);
  const id = /: (s_[0-9a-f]{6})/.exec(u.ws("assign", "claude-code-s1", "northwind").out)?.[1] ?? null;
  u.ws("summary", "claude-code-s1", "Fixed duplicate charges on retry");

  // Before signing in, nothing leaves the computer. Signing in (free) syncs everything: the record
  // key is made, every session is sent, the unassigned one too; the next sync has nothing new.
  assert.match(u.ws("sync").out, /Sign in first/);
  const login = await signIn(server, u, "lena@example.com");
  assert.equal(login.code, 0, login.out);
  assert.match(login.out, /Signed in as lena@example.com/);
  assert.match(login.out, /recovery code is saved in/);
  assert.match(login.out, /Sent 3 sessions/);
  assert.match(u.ws("sync").out, /up to date/);
  const code = codeIn(u);
  assert.ok(code, "workstub key shows the recovery code");
  assert.match(u.ws("status").out, /Account: lena@example.com, free/);

  // The client's details and the business name, on the account (as the agent does through MCP).
  const api = accountApi(server, u);
  await ok(api("PUT", "/v1/clients/northwind", { rate: 110, email: "billing@northwind.test", cycle: "week" }));
  await ok(api("PATCH", "/v1/settings", { name: "Lena Ortiz" }));
  assert.match(u.ws("sync").out, /Settings updated from your account/);
  const entries = (await ok(api("GET", `/v1/entries?from=${firstWeek.from}&to=${firstWeek.to}&client=northwind`))).entries;
  assert.equal(entries.length, 2);
  const mine = entries.find((e) => e.session === "claude-code-s1"), other = entries.find((e) => e.session === "claude-code-s2");
  assert.equal(mine.description, "Fixed duplicate charges on retry");

  // A free account previews its documents, marked PREVIEW, and is offered Professional to make them.
  const preview = await ok(api("POST", "/v1/documents", { client: "northwind", ...firstWeek, preview: "files" }));
  assert.deepEqual(preview.files.map((f) => f.name.replace(/-northwind.*/, "")).sort(), ["invoice-preview", "timesheet-preview"]);
  const previewPdf = Buffer.from(preview.files.find((f) => f.name.startsWith("invoice")).data, "base64");
  const previewText = execFileSync("pdftotext", ["-", "-"], { input: previewPdf }).toString();
  assert.match(previewText, /\d{4}-0001/, "the number it would get");
  assert.match(previewText, /Preview — not a valid invoice\. Upgrade to Workstub Professional to issue it\./);
  assert.equal((await checkSeal(previewPdf, server.pub)).status, "none", "a preview carries no proof");
  assert.equal((await ok(api("GET", "/v1/documents"))).documents.length, 0, "a preview isn't kept");
  const refused = await api("POST", "/v1/documents", { client: "northwind", ...firstWeek });
  assert.equal(refused.status, 402);
  assert.match(refused.body.error, /^northwind · \w{3} \d+ to \w{3} \d+, 20\d\d — 1\.75 billable hours · \$192\.50 ready to invoice\. Your paperwork is ready: upgrade to Professional \(US\$19\/month, cancel anytime\) to make the invoice and timesheet from 2 recorded sessions\. Your records stay yours\. → http\S+\/fake\/checkout\?id=/);
  const status = await server.api("GET", "/api/status", null, sessionOf(u));
  assert.equal(status.status, 200);

  // The server holds the records encrypted: no folder, file or command can be read in them.
  const blobs = await (await server.fake("/fake/blobs")).json();
  assert.equal(blobs.length, 3);
  for (const b of blobs) {
    const bytes = Buffer.from(b.data, "base64");
    assert.ok(bytes.length > 100);
    for (const leak of ["secret-pricing", "npm test", app, personal, "northwind", "claude-code", '"ev"']) assert.ok(!bytes.includes(leak), "readable in the stored record: " + leak);
  }
  // What the server keeps readable has no folder: entries carry a hash of it, and who they are for
  // comes from the choices synced with the settings.
  const kept = JSON.stringify(await (await server.fake("/fake/store")).json());
  for (const leak of [u.dir, "/work/", "dotfiles", "secret-pricing", "zshrc"]) assert.ok(!kept.includes(leak), "readable on the server: " + leak);
  assert.match(kept, /"place":"[0-9a-f]{16}"/);
  assert.match(kept, /"claude-code-s1":\{"client":"northwind"/);

  // Professional, from the link in that answer: charged from day one, no trial.
  const checkout = /(http\S+\/fake\/checkout\?id=\S+)/.exec(refused.body.error)[1];
  assert.equal((await fetch(checkout, { redirect: "manual" })).status, 303);
  const plan = await ok(server.api("GET", "/api/plan", null, sessionOf(u)));
  assert.equal(plan.plan, "pro");
  assert.ok(!plan.trial, "no trial");
  assert.match(u.ws("status").out, /Workstub Professional until \d{4}-\d\d-\d\d/);

  // Nothing is due until the week ends; then one delivery reaches the contractor, once.
  await server.fake("/fake/schedule");
  const ours = async () => (await sent("lena@example.com")).filter((m) => /northwind/.test(m.subject) && !m.copyOf);
  assert.deepEqual(await ours(), []);
  await server.advance(6 * DAY); // next Tuesday
  await server.fake("/fake/schedule");
  await server.fake("/fake/schedule");
  const deliveries = await ours();
  assert.equal(deliveries.length, 1, "a period is emailed once, however often the schedule runs");
  const names = deliveries[0].attachments;
  assert.ok(names.some((n) => /^timesheet-.*\.xlsx$/.test(n)), names.join());
  assert.ok(!names.some((n) => /^report-/.test(n)), names.join());
  assert.ok(names.some((n) => /^invoice-.*\.pdf$/.test(n)), names.join());
  assert.ok(!names.some((n) => n.endsWith(".json")));
  assert.match(deliveries[0].subject, /^northwind · Week of \w{3} \d+ · \$192\.50$/);
  const letter = (await lastMail("lena@example.com")).text;
  assert.match(letter, /1\.75 hours · 2 sessions · 1 day worked/);
  assert.match(letter, new RegExp(`/app\\?client=northwind&from=${firstWeek.from}&to=${firstWeek.to}#work`));
  assert.match(letter, /Resend documents/);
  assert.deepEqual(await sent("billing@northwind.test"), [], "never to the client");
  assert.ok((await ok(api("GET", "/v1/documents"))).documents.some((d) => d.scheduled && d.from === firstWeek.from), "listed with the documents, to resend from the app");

  // The contractor tries to change one entry's hours (through the agent, on the account): it is
  // on the delivered invoice, so it stays. Resent, the same documents.
  const number = /^invoice-(.+)\.pdf$/.exec(names.find((n) => n.startsWith("invoice-")))[1];
  const locked = await api("PATCH", `/v1/entries/${encodeURIComponent(mine.key)}`, { hours: 3 });
  assert.deepEqual([locked.status, locked.body.error], [409, `This work is on invoice ${number}.`]);
  await ok(api("POST", "/v1/documents", { client: "northwind", ...firstWeek, send: "me" }));
  const again = (await ours()).at(-1);
  assert.match(again.subject, /\$192\.50$/);
  assert.deepEqual([...again.attachments].sort(), [...names].sort(), "the same documents, the same invoice number");
  await server.advance(2 * DAY);
  await server.fake("/fake/schedule");
  assert.equal((await ours()).length, 2, "the period isn't delivered again");
  assert.deepEqual(await sent("billing@northwind.test"), []);

  // The invoice the server makes for that period again keeps its number and its work.
  const made = await make(api, u, { client: "northwind", ...firstWeek, make: ["invoice"] });
  assert.equal(made.document.number, number);
  const inv = JSON.parse(readFileSync(made.paths.find((p) => p.endsWith(".json")), "utf8"));
  assert.equal(inv.lines.find((l) => l.session === mine.short).hours, 1);
  assert.equal(inv.lines.find((l) => l.session === other.short).hours, 0.75);
  assert.equal(inv.total, 192.5);
  assert.match(inv.lines.find((l) => l.session === mine.short).text, /Fixed duplicate charges on retry/);

  // The PDF itself carries Workstub's proof: it reads normally, checks out with no records at
  // hand, and any edit to the file is caught, on the verify page.
  const pdfFile = made.paths.find((p) => p.endsWith(".pdf"));
  const pdfWords = execFileSync("pdftotext", [pdfFile, "-"]).toString();
  assert.match(pdfWords, /Professional services/, "one line for the period: the task is the timesheet's");
  assert.doesNotMatch(pdfWords, /Fixed duplicate charges on retry/);
  const proof = await checkSeal(readFileSync(pdfFile), server.pub);
  assert.equal(proof.status, "valid");
  assert.ok(proof.proof.lines.some((l) => l.session === mine.short && l.hours === 1 && l.received));
  const bytes = readFileSync(pdfFile);
  const at = bytes.indexOf("192.5") >= 0 ? bytes.indexOf("192.5") : bytes.length - 40;
  bytes[at] = bytes[at] === 0x31 ? 0x32 : 0x31;
  writeFileSync(pdfFile.replace(".pdf", "-edited.pdf"), bytes);
  assert.equal((await checkSeal(readFileSync(pdfFile.replace(".pdf", "-edited.pdf")), server.pub)).status, "changed");
  const vp = await page({ width: 390 });
  await vp.goto(server.url + "/verify");
  await vp.setInputFiles("#file", pdfFile);
  await vp.waitForSelector(".verdict.valid:has-text('unchanged since')");
  assert.match(await vp.textContent("#lines"), new RegExp(mine.short));
  // Each check passed, failed or incomplete: the signature passes; the timestamp, from a live
  // authority, may be there or not, but is never shown as passed on its own.
  const checksNow = () => vp.locator("#checks li").evaluateAll((li) => li.map((x) => [x.className, x.querySelector("b").textContent]));
  const good = await checksNow();
  assert.deepEqual(good[0], ["pass", "Workstub signature"]);
  assert.equal(good[1][1], "Independent timestamp");
  assert.ok(good.every(([state]) => ["pass", "fail", "incomplete"].includes(state)), JSON.stringify(good));
  await vp.setInputFiles("#file", pdfFile.replace(".pdf", "-edited.pdf"));
  await vp.waitForSelector(".verdict.bad:has-text('Changed after Workstub made it')");
  assert.deepEqual((await checksNow())[0], ["fail", "Workstub signature"]);
  assert.ok(!(await checksNow()).some(([state]) => state === "pass"), "nothing passes in a changed file");
  assert.match(await vp.textContent("#lines-title"), /unverified/);
  assert.deepEqual(vp.errors, []);
  await vp.close();

  // More work on the account shows in the next documents.
  await ok(api("POST", "/v1/entries", { client: "northwind", date: mine.date, hours: 0.5, description: "Call with Northwind" }));

  // API keys: made while signed in on the site, shown once, work on /v1 until deleted.
  const site = await siteSessionOf(server, u);
  const apiKey = await ok(server.api("POST", "/api/apikeys", { name: "MCP" }, site));
  assert.match(apiKey.key, /^wsk_[0-9a-f]{12}_/);
  assert.deepEqual((await server.api("GET", "/api/apikeys", null, site)).body.keys.map((k) => k.name), ["MCP"]);
  assert.ok(!JSON.stringify((await server.api("GET", "/api/apikeys", null, site)).body).includes(apiKey.key.split("_").slice(2).join("_")), "the secret isn't shown again");
  assert.equal((await server.api("GET", "/v1/clients", null, apiKey.key)).body.clients[0].name, "northwind");
  assert.equal((await server.api("GET", "/v1/clients", null, apiKey.key.slice(0, -2) + "xx")).status, 401);
  assert.equal((await server.api("POST", "/api/apikeys", { name: "x" }, apiKey.key)).status, 401, "a key can't make keys");
  assert.equal((await server.api("DELETE", `/api/apikeys/${apiKey.id}`, null, site)).status, 200);
  assert.equal((await server.api("GET", "/v1/clients", null, apiKey.key)).status, 401);

  // A second computer on the same account, with work of its own in that week.
  const laptop = user(server);
  laptop.record({ id: "l1", cwd: laptop.work("northwind"), start: t - 6 * HOUR, minutes: 30, files: ["src/laptop.ts"] });
  // It syncs at once, with a record key of its own.
  const joined = await signIn(server, laptop, "lena@example.com");
  assert.equal(joined.code, 0, joined.out);
  assert.match(joined.out, /Signed in/);
  assert.doesNotMatch(joined.out, /--use/);
  assert.notEqual(codeIn(laptop), code);
  assert.match(joined.out, /Settings updated from your account/);
  assert.match(joined.out, /Sent 1 session/);
  assert.equal((await (await server.fake("/fake/blobs")).json()).length, 4);
  // The settings came over: the client is known here; this computer's session is chosen for it.
  assert.equal(JSON.parse(laptop.ws("status", "--json").out).recording.unassigned, 1);
  assert.doesNotMatch(laptop.ws("assign", "latest", "northwind").out, /Added client/);
  assert.match(laptop.ws("sync").out, /up to date/);

  // One timesheet, made by the server from both computers' work and the work added by hand.
  const sheet = await make(accountApi(server, laptop), laptop, { client: "northwind", ...firstWeek, make: ["timesheet"] });
  const xlsx = sheet.paths.find((p) => p.endsWith(".xlsx"));
  const xml = xlsxText(xlsx);
  const l1 = (await ok(api("GET", `/v1/entries?from=${firstWeek.from}&to=${firstWeek.to}&client=northwind`))).entries.find((e) => e.session === "claude-code-l1");
  for (const s of [mine.short, other.short, l1.short]) assert.match(xml, new RegExp(s));
  assert.match(xml, /Fixed duplicate charges on retry/, "invoiced work as invoiced");
  assert.match(xml, /Call with Northwind/, "work added by hand through the API");
  assert.match(xml, /<v>0\.5<\/v>/);
  assert.equal((await checkSeal(readFileSync(xlsx), server.pub)).status, "valid");
  execFileSync("unzip", ["-tq", xlsx]);

  // The first computer takes the newer settings: both computers' choices are kept.
  assert.match(u.ws("sync").out, /Settings updated from your account/);
  const chosen = JSON.parse(readFileSync(join(u.env.WORKSTUB_HOME, "assignments.json"), "utf8"));
  assert.deepEqual(Object.keys(chosen).filter((k) => !k.startsWith("folder-")).sort(), ["claude-code-l1", "claude-code-s1"]);
});

test("plans end: cancel in the portal; nothing is delivered and documents need Professional again, while sync stays free; starting again charges from day one", async () => {
  await moveTo(3, 15);
  const u = user(server);
  const dir = u.work("acme");
  u.record({ id: "t1", cwd: dir, start: server.now().getTime() - 2 * HOUR, minutes: 40, files: ["a.ts"] });
  u.ws("assign", "latest", "acme");
  await signIn(server, u, "sam@example.com");
  const api = accountApi(server, u);
  await ok(api("PUT", "/v1/clients/acme", { cycle: "week" }));
  await ok(api("PATCH", "/v1/settings", { name: "Sam" }));
  await startPlan(server, u);
  assert.equal((await server.api("POST", "/api/checkout", { plan: "pro" }, await siteSessionOf(server, u))).status, 400, "already has it");
  const day = iso(server.now());
  const made = await ok(api("POST", "/v1/documents", { client: "acme", from: day, to: day, make: ["timesheet"], send: "me" }));
  assert.equal(made.document.sent.to, "sam@example.com");
  const docs = async () => (await sent("sam@example.com")).filter((m) => m.attachments.length);
  assert.equal((await docs()).length, 1);
  assert.ok((await docs())[0].attachments.some((n) => n.endsWith(".xlsx")));

  const { url } = await ok(server.api("POST", "/api/portal", null, await siteSessionOf(server, u)));
  assert.equal((await fetch(url, { redirect: "manual" })).status, 303);
  await server.advance(2 * DAY);
  u.record({ id: "t2", cwd: dir, start: server.now().getTime() - HOUR, minutes: 30, files: ["b.ts"] });
  // The hook started a sync in the background already; this one sends it or waits its turn.
  const synced = u.ws("sync");
  assert.equal(synced.code, 0, synced.out);
  // t1 too when no earlier sync sent it yet (timing); what matters is that t2 reached the account.
  assert.match(synced.out, /Sent [12] sessions?|up to date/);
  assert.ok((await (await server.fake("/fake/blobs")).json()).some((b) => b.key.endsWith("/claude-code-t2")), "syncing stays free");
  assert.match(u.ws("status").out, /Account: sam@example.com, free/);
  const again = await api("POST", "/v1/documents", { client: "acme", from: day, to: day, make: ["timesheet"], send: "me" });
  assert.equal(again.status, 402);
  assert.match(again.body.error, /upgrade to Professional \(US\$19\/month, cancel anytime\) to make the timesheet/);
  assert.equal((await api("POST", "/v1/documents", { client: "acme", from: day, to: day, preview: "files" })).status, 200, "previews stay free");

  // The week ends with the plan gone: the schedule sends this account nothing.
  await server.advance(6 * DAY);
  await server.fake("/fake/schedule");
  assert.equal((await docs()).length, 1);

  await startPlan(server, u);
  const p = await ok(server.api("GET", "/api/plan", null, sessionOf(u)));
  assert.equal(p.plan, "pro");
  assert.ok(!p.trial);
});

test("a French-speaking client: their own contact, terms and notes on a French invoice, emailed to you, not to them", async () => {
  await moveTo(3, 15);
  const u = user(server);
  const dir = u.work("boreal");
  u.record({ id: "f1", cwd: dir, start: server.now().getTime() - 3 * HOUR, minutes: 90, files: ["a.ts"] });
  u.ws("assign", "latest", "boreal");
  await signIn(server, u, "nora@example.com");
  const api = accountApi(server, u);
  await ok(api("PATCH", "/v1/settings", { name: "Nora Lee", paymentTermsDays: 15 }));
  const bad = await api("PUT", "/v1/clients/boreal", { email: "factures@boreal", locale: "fr-CA" });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /email must be an email address/);
  assert.match((await api("PUT", "/v1/clients/boreal", { cc: ["a@b.test"] })).body.error, /unknown field in client: cc/);
  assert.match((await api("PUT", "/v1/clients/boreal", { locale: "french" })).body.error, /locale must look like/);
  const added = await ok(api("PUT", "/v1/clients/boreal", { rate: 100, email: "factures@boreal.test", contact: "Élise Tremblay", paymentTermsDays: 45, notes: "Bon de commande 4471", locale: "fr-CA" }));
  assert.deepEqual([added.contact, added.paymentTermsDays, added.locale], ["Élise Tremblay", 45, "fr-CA"]);
  await startPlan(server, u);
  const month = iso(new Date(server.now().getFullYear(), server.now().getMonth(), 1));
  assert.equal((await api("POST", "/v1/documents", { client: "boreal", from: month, to: iso(server.now()), make: ["invoice"], send: "client" })).status, 400);
  const made = await make(api, u, { client: "boreal", from: month, to: iso(server.now()), make: ["invoice"], send: "me" });
  assert.equal(made.document.sent.to, "nora@example.com");
  assert.deepEqual(await sent("factures@boreal.test"), []);
  const [mine] = await sent("nora@example.com").then((l) => l.filter((m) => m.subject.startsWith("boreal · ")));
  assert.match(mine.subject, /^boreal · .+ · \$150\.00$/, "your email is in English, the invoice in French");

  const json = made.paths.find((f) => f.endsWith(".json"));
  const inv = JSON.parse(readFileSync(json, "utf8"));
  assert.equal(Date.parse(inv.due) - Date.parse(inv.issued), 45 * DAY, "the client's 45 days, not your 15");
  const text = execFileSync("pdftotext", ["-layout", json.replace(".json", ".pdf"), "-"]).toString().replace(/\s+/g, " ");
  for (const w of ["FACTURE", "FACTURER À", "À l’attention de : Élise Tremblay", "factures@boreal.test", "Bon de commande 4471", "Total à payer", "150,00 $"]) assert.ok(text.includes(w), `${w}\n${text}`);
  assert.ok(!text.includes("?"), text);
});

test("on Professional, the agent's API and the app work on one book; documents are emailed to you from the app after confirming, never to the client, and sends are limited per day", async () => {
  await moveTo(3, 15);
  const u = user(server);
  u.record({ id: "e1", cwd: u.work("acme"), start: server.now().getTime() - 3 * HOUR, minutes: 60, files: ["a.ts"] });
  u.ws("assign", "latest", "acme");
  await signIn(server, u, "rosa@example.com");
  const api = accountApi(server, u);
  await ok(api("PATCH", "/v1/settings", { name: "Rosa Diaz" }));
  await ok(api("PUT", "/v1/clients/acme", { rate: 120 }));
  await startPlan(server, u);
  const session = sessionOf(u), plan = await planTokenOf(server, u);
  const day = server.now().toLocaleDateString("en-CA");

  // Work added and changed through the API is the account's book, whichever token is used.
  const added = await ok(api("POST", "/v1/entries", { client: "acme", date: day, hours: 2, description: "Call with Acme" }));
  const there = async () => (await server.api("GET", `/v1/entries?from=${day}&to=${day}&client=acme`, null, plan)).body.entries;
  assert.ok((await there()).some((e) => e.key === added.key && e.hours === 2));
  const recorded = (await there()).find((e) => e.kind === "recorded");
  await ok(api("PATCH", `/v1/entries/${encodeURIComponent(recorded.key)}`, { description: "Shipped the export", billable: false }));
  assert.equal((await there()).find((e) => e.key === recorded.key).billable, false);
  await ok(api("PATCH", `/v1/entries/${encodeURIComponent(recorded.key)}`, { billable: true }));

  // The app: after making, email them to you, after confirming; never to the client, even with its email.
  assert.equal((await server.api("PUT", "/v1/clients/acme", { email: "billing@acme.test" }, plan)).status, 200);
  const p = await page();
  await p.goto(server.url + "/account");
  await p.evaluate((s) => localStorage.setItem("ws-session", s), session);
  const openMake = async () => {
    await p.goto(server.url + "/app#make");
    await p.reload();
    await p.waitForSelector("#m-client option", { state: "attached" });
    await p.fill("#m-to", day); // first: the server's clock is ahead of this month
    await p.fill("#m-from", day);
    await p.waitForSelector("#m-pages canvas");
    assert.equal(await p.getByRole("button", { name: /^Email to/ }).count(), 0, "nothing to email before making");
    await p.getByRole("button", { name: "Make" }).click();
    await p.getByRole("button", { name: "Email to me" }).waitFor();
  };
  let asked = [];
  p.on("dialog", (d) => { asked.push(d.message()); asked.length === 1 ? d.dismiss() : d.accept(); });
  await openMake();
  assert.equal(await p.getByRole("button", { name: "Email to acme" }).count(), 0, "no button to email the client");
  await p.getByRole("button", { name: "Email to me" }).click(); // dismissed: nothing goes
  await p.getByRole("button", { name: "Email to me" }).click();
  await p.waitForSelector("#m-status:has-text('Emailed to rosa@example.com')");
  assert.match(asked[0], /rosa@example\.com/);
  const mineSent = (await sent("rosa@example.com")).filter((m) => /^acme · /.test(m.subject));
  assert.equal(mineSent.length, 1, "the dismissed one wasn't sent");
  assert.deepEqual(mineSent[0].attachments.map((n) => n.split("-")[0]).sort(), ["invoice", "timesheet"]);
  assert.deepEqual(await sent("billing@acme.test"), []);
  const docs = (await server.api("GET", "/v1/documents", null, plan)).body.documents;
  assert.deepEqual(docs.slice(0, 2).map((d) => d.sent?.to), ["rosa@example.com", undefined]);
  // Documents: who each went to, Resend only for one that was emailed, and Verify at hand.
  await p.goto(server.url + "/app#documents");
  const rows = p.locator("#d-rows tr");
  await rows.nth(1).waitFor();
  assert.match(await rows.nth(0).textContent(), /Emailed to rosa@example\.com/);
  assert.equal(await rows.nth(0).getByRole("button", { name: /^Resend/ }).count(), 1);
  assert.match(await rows.nth(1).textContent(), /Not emailed/);
  assert.equal(await rows.nth(1).getByRole("button", { name: /^Resend/ }).count(), 0, "nothing to resend before an email");
  assert.equal(await p.getByRole("link", { name: "Verify" }).getAttribute("href"), "/verify");
  assert.deepEqual(p.errors, []);
  await p.close();

  // The agent sends the same way, through the API: to you only.
  assert.equal((await api("POST", "/v1/documents", { client: "acme", from: day, to: day, make: ["invoice"], send: "client" })).status, 400);
  const made = await ok(api("POST", "/v1/documents", { client: "acme", from: day, to: day, make: ["invoice"], send: "me" }));
  assert.equal(made.document.sent.to, "rosa@example.com");
  assert.equal((await ok(api("GET", "/v1/documents"))).documents[0].sent.to, "rosa@example.com", "listed with the app's");

  // At most 50 sends a day per account.
  let n = 0, last;
  for (let i = 0; i < 60; i++) {
    last = await server.api("POST", "/v1/documents", { client: "acme", from: day, to: day, make: ["timesheet"], send: "me" }, plan);
    if (last.status !== 200) break;
    n++;
  }
  assert.equal(last.status, 429);
  assert.equal(n, 48, "one was sent from the app and one by the agent");
});

test("sign-in: wrong codes are limited, sessions expire", async () => {
  const { api } = server;
  assert.equal((await api("POST", "/api/login", { email: "kim@example.com" })).status, 200);
  for (let i = 0; i < 5; i++) assert.match((await api("POST", "/api/login/verify", { email: "kim@example.com", code: "000000" })).body.error, /isn't right/);
  assert.match((await api("POST", "/api/login/verify", { email: "kim@example.com", code: "000000" })).body.error, /Too many wrong codes/);
  const real = (await lastMail("kim@example.com")).code;
  assert.notEqual((await api("POST", "/api/login/verify", { email: "kim@example.com", code: real })).status, 200, "a code must stop working after too many wrong tries");

  const u = user(server);
  await signIn(server, u, "kim@example.com");
  assert.match(u.ws("status").out, /Account: kim@example.com, free/);
  await server.advance(91 * DAY);
  assert.match(u.ws("status").out, /not signed in/);
  assert.match(u.ws("sync").out, /Sign in first/);
  assert.match(u.ws("statusline").out, /./, "the status line still prints, from the last sync");
  // Signing out forgets the session here; recording goes on.
  await signIn(server, u, "kim@example.com");
  assert.match(u.ws("logout").out, /Signed out/);
  assert.match(u.ws("status").out, /not signed in/);
});

test("the helper's sign-in can't be completed by another page: the state must match", async () => {
  const u = user(server);
  const { spawn } = await import("node:child_process");
  const proc = spawn(join(process.cwd(), "bin/workstub"), ["login", "--no-browser"], { env: u.clocked(), stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  proc.stdout.on("data", (d) => (out += d));
  await new Promise((r) => { const t = setInterval(() => { if (/authorize/.test(out)) { clearInterval(t); r(); } }, 20); });
  const redirect = new URL(new URL(/http\S+authorize\S+/.exec(out)[0]).searchParams.get("redirect_uri"));
  const forged = await fetch(`${redirect}?code=stolen&state=wrong`);
  assert.equal(forged.status, 400);
  proc.kill();
});

test("the API refuses what it should", async () => {
  const { api } = server;
  assert.equal((await api("POST", "/api/login", { email: "not-an-email" })).status, 400);
  assert.equal((await api("GET", "/api/plan", null, "forged.token")).status, 401);
  assert.equal((await api("POST", "/api/stamp", { root: "0".repeat(64) }, "x.y")).status, 401);
  assert.equal((await api("GET", "/api/nothing")).status, 404);
  for (let i = 0; i < 5; i++) await api("POST", "/api/login", { email: "flood@example.com" });
  assert.equal((await api("POST", "/api/login", { email: "flood@example.com" })).status, 429);

  // A session token can't stand in for a plan token.
  const u = user(server);
  await signIn(server, u, "lee@example.com");
  const session = sessionOf(u);
  assert.equal((await api("POST", "/api/stamp", { root: "a".repeat(64) }, session)).status, 401);
  assert.equal((await api("GET", "/v1/settings")).status, 401);
  assert.equal((await api("GET", "/v1/settings", null, session)).status, 200, "the API is for every account");
  assert.equal((await api("PUT", "/v1/clients/acme", {}, session)).status, 200);
  const day = server.now().toLocaleDateString("en-CA");
  assert.equal((await api("POST", "/v1/entries", { client: "acme", date: day, hours: 1, description: "Call" }, session)).status, 200);
  assert.equal((await api("POST", "/v1/documents", { client: "acme", from: day, to: day, preview: true }, session)).status, 200, "a preview is free");
  const made = await api("POST", "/v1/documents", { client: "acme", from: day, to: day }, session);
  assert.equal(made.status, 402, "making documents needs Professional");
  assert.match(made.body.error, /^acme · \w{3} \d+, 20\d\d — 1 billable hour ready to invoice\. Your paperwork is ready: upgrade to Professional \(US\$19\/month, cancel anytime\) to make the invoice and timesheet\. Your records stay yours\. → http\S+checkout/);
  assert.doesNotMatch(made.body.error, /trial|free month|days free/i);
});
