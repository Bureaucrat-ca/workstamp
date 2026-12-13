import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { closeBrowser, page, signIn, startPlan, startServer, user } from "./harness.mjs";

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
const files = (u, client, doc) => readdirSync(join(u.out, client, doc)).map((f) => join(u.out, client, doc, f));

// Text of every XML part of an .xlsx (a zip), to read a timesheet the way a spreadsheet app would.
const xlsxText = (file) => execFileSync("unzip", ["-p", file], { encoding: "utf8" });
const recoveryCode = (out) => /([0-9A-Z]{4}(?:-[0-9A-Z]{4}){12})/.exec(out)?.[1];
const shortIds = (u) => [...u.ws("log").out.matchAll(/(s_[0-9a-f]{6})/g)].map((m) => m[1]);

test("a freelancer records work, starts Professional, gets scheduled documents, and the client gets a copy after review", async () => {
  await moveTo(3, 15); // a Wednesday afternoon: the work below falls inside this week
  const firstWeek = server.now().toLocaleDateString("en-CA");
  const u = user(server);
  const app = u.work("northwind/app");
  const t = server.now().getTime();
  u.record({ id: "s1", cwd: app, start: t - 4 * HOUR, minutes: 60, files: ["src/secret-pricing.ts"] });
  u.record({ id: "s2", cwd: app, start: t - 2.5 * HOUR, minutes: 45 }); // runs `npm test`
  const personal = u.work("dotfiles");
  u.record({ id: "s3", cwd: personal, start: t - 1 * HOUR, minutes: 20, files: ["zshrc"] }); // never assigned
  const added = u.ws("client", "add", "northwind", "--rate", "110", "--email", "billing@northwind.test", "--send-to-client", "--timesheet", "week", "--report", "week", "--invoice", "week");
  assert.equal(added.code, 0, added.out);
  assert.match(u.ws("assign", "claude-code-s1", "northwind").out, /: northwind$/m); // s2, in the same folder, follows
  assert.match(added.out, /110\/h/);
  assert.match(added.out, /to you and to billing@northwind\.test after 48 hours/);
  assert.match(u.ws("setup", "--from", "Lena Ortiz").out, /Lena Ortiz/);
  const [id, other] = shortIds(u);
  u.ws("summary", id, "Fixed duplicate charges on retry");

  // Before paying: syncing needs sign-in, and nothing more (a free account); delivery needs a plan.
  assert.match(u.ws("sync").out, /Sign in first/);
  assert.match((await signIn(server, u, "lena@example.com")).out, /Signed in as lena@example.com/);
  assert.match(u.ws("plan").out, /no plan/);
  // The first sync makes the record key and sends every session, the unassigned one too; the next
  // has nothing new.
  const first = u.ws("sync");
  assert.equal(first.code, 0, first.out);
  assert.match(first.out, /Made your record key/);
  assert.match(first.out, /Sent 3 sessions/);
  assert.match(u.ws("sync").out, /up to date/);
  const status = u.ws("status");
  assert.equal(status.code, 1, status.out);
  assert.match(status.out, /needs a paid plan/);
  assert.match(u.ws("make", "northwind", "invoice", "--email").out, /needs Workstub Professional/);

  await startPlan(server, u);
  assert.match(u.ws("plan").out, /Workstub Professional, free until \d{4}-\d\d-\d\d/);
  assert.match(u.ws("sync").out, /up to date/);
  const code = recoveryCode(u.ws("key").out);
  assert.ok(code, "workstub key shows the recovery code");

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
  // The day entries did arrive: the account knows the client and its schedule.
  const st = u.ws("status");
  assert.equal(st.code, 0, st.out);
  assert.match(st.out, /northwind \(copies to billing@northwind\.test\)/);
  assert.match(st.out, /timesheet: every week, next after \d{4}-\d\d-\d\d/);
  assert.doesNotMatch(st.out, /last sent/);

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
  assert.ok(names.some((n) => /^report-.*\.pdf$/.test(n)), names.join());
  assert.ok(names.some((n) => /^invoice-.*\.pdf$/.test(n)), names.join());
  assert.ok(!names.some((n) => n.endsWith(".json")));
  const letter = (await lastMail("lena@example.com")).text;
  assert.match(letter, /workstub hours northwind/);
  assert.match(letter, /billing@northwind\.test in 48 hours/);
  assert.doesNotMatch(letter, /\/v\//, "no client links any more");
  assert.deepEqual(await sent("billing@northwind.test"), [], "the client waits for the review");
  assert.match(u.ws("status").out, /timesheet: every week, last sent for /);

  // During the review the contractor changes one entry's hours here and syncs; after 48 hours the
  // client gets the documents made again with that change, sent in the contractor's name.
  const entry = new RegExp(`(\\d{4}-\\d\\d-\\d\\d)  ${id}`).exec(u.ws("hours", "northwind", "--period", "last").out);
  assert.ok(entry, "the session is listed in last period's hours");
  assert.match(u.ws("hours", "northwind", id, entry[1], "3").out, /3 billable hours/);
  assert.equal(u.ws("sync").code, 0);
  await server.advance(47 * HOUR);
  await server.fake("/fake/schedule");
  assert.deepEqual(await sent("billing@northwind.test"), [], "not before 48 hours");
  await server.advance(2 * HOUR);
  await server.fake("/fake/schedule");
  await server.fake("/fake/schedule");
  const toClient = await sent("billing@northwind.test");
  assert.equal(toClient.length, 1, "the client copy goes once");
  assert.deepEqual(toClient[0].cc, ["lena@example.com"]);
  assert.equal(toClient[0].replyTo, "lena@example.com");
  assert.match(toClient[0].subject, /^Lena Ortiz: /);
  assert.deepEqual([...toClient[0].attachments].sort(), [...names].sort(), "same documents, same invoice number");
  assert.ok((await sent("lena@example.com")).some((m) => m.copyOf === "billing@northwind.test"));
  assert.equal((await ours()).length, 1, "the contractor isn't sent the period again");
  assert.match((await lastMail("billing@northwind.test")).text, /Review and approve: \S+\/approve#\S+/, "the client copy links to the approval page");
  assert.match(u.ws("documents").out, /northwind .* sent to billing@northwind\.test/s, "the scheduled client copy is listed with the documents");

  // The invoice the server makes for that period now (what the client got) carries the change,
  // keeps the delivered number, and checks out against this computer's records.
  const made = u.ws("make", "northwind", "invoice", "--period", firstWeek);
  assert.equal(made.code, 0, made.out);
  const number = /^invoice-(.+)\.pdf$/.exec(names.find((n) => n.startsWith("invoice-")))[1];
  const file = files(u, "northwind", "invoice").find((f) => f.endsWith(`invoice-${number}.json`));
  assert.ok(file, made.out);
  const inv = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(inv.lines.find((l) => l.session === id).hours, 3);
  assert.equal(inv.lines.find((l) => l.session === other).hours, 0.75);
  assert.equal(inv.total, 412.5);
  assert.match(inv.lines.find((l) => l.session === id).text, /Fixed duplicate charges on retry/);
  const ok = u.ws("verify", file);
  assert.equal(ok.code, 0, ok.out);
  assert.match(ok.out, /2 records match/);
  const edited = file.replace(".json", "-edited.json");
  writeFileSync(edited, JSON.stringify({ ...inv, sessions: inv.sessions.slice(1) }));
  assert.equal(u.ws("verify", edited).code, 1);

  // The PDF itself carries Workstub's proof: it reads normally, checks out with no records at
  // hand, and any edit to the file is caught.
  const pdfFile = file.replace(".json", ".pdf");
  assert.match(execFileSync("pdftotext", [pdfFile, "-"]).toString(), /Fixed duplicate charges on retry/);
  const proof = u.ws("verify", pdfFile);
  assert.equal(proof.code, 0, proof.out);
  assert.match(proof.out, /made by Workstub .* unchanged since: invoice/);
  assert.match(proof.out, new RegExp(`${id}  3\\.00 h .*record received`));
  const bytes = readFileSync(pdfFile);
  const at = bytes.indexOf("412.5") >= 0 ? bytes.indexOf("412.5") : bytes.length - 40;
  bytes[at] = bytes[at] === 0x31 ? 0x32 : 0x31;
  writeFileSync(pdfFile.replace(".pdf", "-edited.pdf"), bytes);
  const caught = u.ws("verify", pdfFile.replace(".pdf", "-edited.pdf"));
  assert.equal(caught.code, 1);
  assert.match(caught.out, /changed after Workstub made it/);
  // The verify page, in the browser, says the same of both files.
  const vp = await page({ width: 390 });
  await vp.goto(server.url + "/verify");
  await vp.setInputFiles("#file", pdfFile);
  await vp.waitForSelector(".verdict.valid:has-text('unchanged since')");
  assert.match(await vp.textContent("#lines"), new RegExp(id));
  await vp.setInputFiles("#file", pdfFile.replace(".pdf", "-edited.pdf"));
  await vp.waitForSelector(".verdict.bad:has-text('Changed after Workstub made it')");
  assert.deepEqual(vp.errors, []);
  await vp.close();

  // The same work through the API (what the app, MCP server and plugin use), on the account.
  const plan = JSON.parse(readFileSync(join(u.env.WORKSTUB_HOME, "account.json"), "utf8")).plan;
  const { api } = server;
  const day = firstWeek.slice(0, 10);
  const week = await api("GET", `/v1/entries?from=${day}&to=${new Date(Date.parse(day) + 6 * 864e5).toISOString().slice(0, 10)}&client=northwind`, null, plan);
  assert.equal(week.status, 200, JSON.stringify(week.body));
  const mineThere = week.body.entries.find((e) => e.short === id);
  assert.equal(mineThere.hours, 3, "the change made on the computer is on the account");
  assert.equal((await api("PATCH", `/v1/entries/${encodeURIComponent(mineThere.key)}`, { description: "Fixed duplicate charges, with tests" }, plan)).status, 200);
  assert.equal((await api("POST", "/v1/entries", { client: "northwind", date: mineThere.date, hours: 0.5, description: "Call with Northwind" }, plan)).status, 200);
  const doc = await api("POST", "/v1/documents", { client: "northwind", from: day, to: mineThere.date, make: ["invoice"] }, plan);
  assert.equal(doc.status, 200, JSON.stringify(doc.body));
  const pdf = doc.body.files.find((f) => f.name.endsWith(".pdf"));
  const apiPdf = join(u.dir, "api-invoice.pdf");
  writeFileSync(apiPdf, Buffer.from(pdf.data, "base64"));
  const apiProof = u.ws("verify", apiPdf);
  assert.equal(apiProof.code, 0, apiProof.out);
  assert.match(apiProof.out, /by hand|0\.50 h/);
  assert.match(execFileSync("pdftotext", [apiPdf, "-"]).toString(), /Call with Northwind[\s\S]*Fixed duplicate charges, with tests|Fixed duplicate charges, with tests[\s\S]*Call with Northwind/);

  // API keys: made while signed in on the site, shown once, work on /v1 until deleted.
  const site = JSON.parse(readFileSync(join(u.env.WORKSTUB_HOME, "account.json"), "utf8")).session;
  const apiKey = await api("POST", "/api/apikeys", { name: "MCP" }, site);
  assert.equal(apiKey.status, 200, JSON.stringify(apiKey.body));
  assert.match(apiKey.body.key, /^wsk_[0-9a-f]{12}_/);
  assert.deepEqual((await api("GET", "/api/apikeys", null, site)).body.keys.map((k) => k.name), ["MCP"]);
  assert.ok(!JSON.stringify((await api("GET", "/api/apikeys", null, site)).body).includes(apiKey.body.key.split("_")[2]), "the secret isn't shown again");
  assert.equal((await api("GET", "/v1/clients", null, apiKey.body.key)).body.clients[0].name, "northwind");
  assert.equal((await api("GET", "/v1/clients", null, apiKey.body.key.slice(0, -2) + "xx")).status, 401);
  assert.equal((await api("POST", "/api/apikeys", { name: "x" }, apiKey.body.key)).status, 401, "a key can't make keys");
  assert.equal((await api("DELETE", `/api/apikeys/${apiKey.body.id}`, null, site)).status, 200);
  assert.equal((await api("GET", "/v1/clients", null, apiKey.body.key)).status, 401);

  // A second computer on the same account, with work of its own in that week.
  const laptop = user(server);
  laptop.record({ id: "l1", cwd: laptop.work("northwind"), start: t - 6 * HOUR, minutes: 30, files: ["src/laptop.ts"] });
  const [mine] = shortIds(laptop);
  await signIn(server, laptop, "lena@example.com");
  assert.match(laptop.ws("plan").out, /free until/);
  const locked = laptop.ws("sync");
  assert.equal(locked.code, 1);
  assert.match(locked.out, /recovery code/);
  assert.match(locked.out, /workstub key --use/);
  assert.equal((await (await server.fake("/fake/blobs")).json()).length, 3, "nothing sent without the key");
  laptop.ws("key", "--use", "0".repeat(52));
  assert.match(laptop.ws("sync").out, /isn't your account's/);
  assert.match(laptop.ws("key", "--use", code.toLowerCase()).out, /Record key saved/);
  assert.equal(recoveryCode(laptop.ws("key").out), code);
  const joined = laptop.ws("sync");
  assert.equal(joined.code, 0, joined.out);
  assert.match(joined.out, /Settings updated from your account/);
  assert.match(joined.out, /Sent 1 session/);
  assert.equal((await (await server.fake("/fake/blobs")).json()).length, 4);
  // The settings came over; this computer's session is chosen for the client here.
  const here = laptop.ws("client");
  assert.match(here.out, /110\/h/);
  assert.match(here.out, /billing@northwind\.test after 48 hours/);
  assert.match(laptop.ws("log").out, /unassigned/);
  assert.doesNotMatch(laptop.ws("assign", "latest", "northwind").out, /Added client/);
  assert.match(laptop.ws("sync").out, /up to date/);

  // One timesheet, made by the server from both computers' work, with the changed hours.
  const sheet = laptop.ws("make", "northwind", "timesheet", "--period", firstWeek);
  assert.equal(sheet.code, 0, sheet.out);
  const xml = xlsxText(files(laptop, "northwind", "timesheet").find((f) => f.endsWith(".xlsx")));
  for (const s of [id, other, mine]) assert.match(xml, new RegExp(s));
  assert.match(xml, /Fixed duplicate charges, with tests/, "the description changed through the API");
  assert.match(xml, /Call with Northwind/, "work added by hand through the API");
  assert.match(xml, /<v>3<\/v>/);
  const sheetProof = laptop.ws("verify", files(laptop, "northwind", "timesheet").find((f) => f.endsWith(".xlsx")));
  assert.equal(sheetProof.code, 0, sheetProof.out);
  assert.match(sheetProof.out, /unchanged since: timesheet/);
  execFileSync("unzip", ["-tq", files(laptop, "northwind", "timesheet").find((f) => f.endsWith(".xlsx"))]);

  // The first computer takes the newer settings: both computers' choices are kept.
  assert.match(u.ws("sync").out, /Settings updated from your account/);
  const chosen = JSON.parse(readFileSync(join(u.env.WORKSTUB_HOME, "assignments.json"), "utf8"));
  assert.deepEqual(Object.keys(chosen).sort(), ["claude-code-l1", "claude-code-s1"]);
});

test("plans end: cancel in the portal, and once the plan lapses nothing is delivered and paid commands stop; a second start has no free month", async () => {
  await moveTo(3, 15);
  const u = user(server);
  const dir = u.work("acme");
  u.record({ id: "t1", cwd: dir, start: server.now().getTime() - 2 * HOUR, minutes: 40, files: ["a.ts"] });
  u.ws("client", "add", "acme", "--timesheet", "week");
  u.ws("assign", "latest", "acme");
  u.ws("setup", "--from", "Sam");
  await signIn(server, u, "sam@example.com");
  await startPlan(server, u);
  assert.match(u.ws("plan").out, /free until/);
  assert.match(u.ws("plan", "--start").out, /already have a plan/);
  assert.match(u.ws("sync").out, /Sent 1 session/);
  const made = u.ws("make", "acme", "timesheet", "--email");
  assert.equal(made.code, 0, made.out);
  assert.match(made.out, /emailed to sam@example\.com/);
  const docs = async () => (await sent("sam@example.com")).filter((m) => m.attachments.length);
  assert.equal((await docs()).length, 1);
  assert.ok((await docs())[0].attachments.some((n) => n.endsWith(".xlsx")));

  const manage = /https?:\/\/\S+/.exec(u.ws("plan", "--manage").out)[0];
  assert.equal((await fetch(manage, { redirect: "manual" })).status, 303);
  await server.advance(2 * DAY); // past the day a plan is trusted without asking the server
  assert.equal(u.ws("sync").code, 0, "syncing stays free");
  const status = u.ws("status");
  assert.equal(status.code, 1, status.out);
  assert.match(status.out, /needs a paid plan/);
  assert.match(u.ws("make", "acme", "timesheet", "--email").out, /needs Workstub Professional/);
  assert.match(u.ws("plan").out, /no plan/);
  const before = files(u, "acme", "timesheet");
  const byHand = u.ws("make", "acme", "timesheet");
  assert.equal(byHand.code, 1, "making documents needs Professional");
  assert.match(byHand.out, /Professional/);
  assert.deepEqual(files(u, "acme", "timesheet"), before, "documents already made are untouched");

  // The week ends with the plan gone: the schedule sends this account nothing.
  await server.advance(6 * DAY);
  await server.fake("/fake/schedule");
  assert.equal((await docs()).length, 1);

  await startPlan(server, u);
  assert.match(u.ws("plan").out, /Workstub Professional, active until/);
});

test("a French-speaking client: their own contact, copies, terms and notes, and a client copy in French", async () => {
  await moveTo(3, 15);
  const u = user(server);
  const dir = u.work("boreal");
  u.record({ id: "f1", cwd: dir, start: server.now().getTime() - 3 * HOUR, minutes: 90, files: ["a.ts"] });
  u.ws("setup", "--from", "Nora Lee", "--due-days", "15");
  const bad = u.ws("client", "add", "boreal", "--email", "factures@boreal", "--locale", "fr-CA");
  assert.equal(bad.code, 1);
  assert.match(bad.out, /email must be an email address/);
  assert.match(u.ws("client", "add", "boreal", "--cc", "a@b.test,nope").out, /each cc must be an email address/);
  assert.match(u.ws("client", "add", "boreal", "--locale", "french").out, /locale must look like/);
  const added = u.ws("client", "add", "boreal", "--rate", "100", "--email", "factures@boreal.test", "--cc", "compta@boreal.test, cfo@boreal.test", "--contact", "Élise Tremblay", "--due-days", "45", "--notes", "Bon de commande 4471", "--locale", "fr-CA");
  assert.equal(added.code, 0, added.out);
  assert.match(added.out, /attn Élise Tremblay · cc compta@boreal\.test, cfo@boreal\.test · due in 45 days · fr-CA/);
  u.ws("assign", "latest", "boreal");
  await signIn(server, u, "nora@example.com");
  await startPlan(server, u);
  const made = u.ws("make", "boreal", "invoice", "--to-client");
  assert.equal(made.code, 0, made.out);
  assert.match(made.out, /sent to factures@boreal\.test, with you copied/);

  const [copy] = await sent("factures@boreal.test");
  assert.deepEqual(copy.cc, ["compta@boreal.test", "cfo@boreal.test", "nora@example.com"]);
  assert.equal(copy.replyTo, "nora@example.com");
  assert.match(copy.subject, /^Nora Lee : facture, du \d+ \S+ 20\d\d au \d+ \S+ 20\d\d$/);
  for (const to of ["compta@boreal.test", "cfo@boreal.test", "nora@example.com"]) assert.ok((await sent(to)).some((m) => m.copyOf === "factures@boreal.test"), to);
  const letter = (await lastMail("factures@boreal.test")).text;
  assert.match(letter, /^Bonjour Élise Tremblay,\n\nVeuillez trouver ci-joint la facture du /);
  assert.match(letter, /Nora Lee/);

  const json = files(u, "boreal", "invoice").find((f) => f.endsWith(".json"));
  const inv = JSON.parse(readFileSync(json, "utf8"));
  assert.equal(Date.parse(inv.due) - Date.parse(inv.issued), 45 * DAY, "the client's 45 days, not your 15");
  const text = execFileSync("pdftotext", ["-layout", json.replace(".json", ".pdf"), "-"]).toString().replace(/\s+/g, " ");
  for (const w of ["FACTURE", "FACTURÉ À", "À l’attention de : Élise Tremblay", "Bon de commande 4471", "TOTAL À PAYER, CAD", "150,00 $"]) assert.ok(text.includes(w), `${w}\n${text}`);
  assert.ok(!text.includes("?"), text);
});

test("signed in to Professional, the commands, the app and the API work on one book; documents are emailed from the app after confirming, and sends are limited per day", async () => {
  await moveTo(3, 15);
  const u = user(server);
  u.record({ id: "e1", cwd: u.work("acme"), start: server.now().getTime() - 3 * HOUR, minutes: 60, files: ["a.ts"] });
  u.ws("setup", "--from", "Rosa Diaz");
  u.ws("client", "add", "acme", "--rate", "120");
  u.ws("assign", "latest", "acme");
  await signIn(server, u, "rosa@example.com");
  await startPlan(server, u);
  assert.equal(u.ws("sync").code, 0);
  const { session, plan } = JSON.parse(readFileSync(join(u.env.WORKSTUB_HOME, "account.json"), "utf8"));
  const day = server.now().toLocaleDateString("en-CA");
  const json = (...args) => { const r = u.ws(...args, "--json"); assert.equal(r.code, 0, r.out); return JSON.parse(r.out); };

  // The commands change the account's book (the one the app and MCP server use), and see its changes.
  const added = json("add", "--client", "acme", "--date", day, "--hours", "2", "--description", "Call with Acme");
  const there = async () => (await server.api("GET", `/v1/entries?from=${day}&to=${day}&client=acme`, null, plan)).body.entries;
  assert.ok((await there()).some((e) => e.key === added.key && e.hours === 2), "work added here is on the account");
  const recorded = (await there()).find((e) => e.kind === "recorded");
  assert.equal((await server.api("PATCH", `/v1/entries/${encodeURIComponent(recorded.key)}`, { description: "Shipped the export" }, plan)).status, 200);
  assert.equal(json("entries", "--from", day, "--to", day).entries.find((e) => e.key === recorded.key).description, "Shipped the export", "a change made in the app is seen here");
  assert.equal(json("edit", "latest", "--not-billable").billable, false);
  assert.equal((await there()).find((e) => e.key === recorded.key).billable, false);
  json("edit", "latest", "--billable");
  assert.match(u.ws("entries", "--from", day, "--to", day).out, /Shipped the export/);

  // The app: after making, email them to you, or to the client once it has an email, after confirming who gets them.
  const p = await page();
  await p.goto(server.url + "/account");
  await p.evaluate((s) => localStorage.setItem("ws-session", s), session);
  const openMake = async () => {
    await p.goto(server.url + "/app#make");
    await p.reload();
    await p.waitForSelector("#m-client option", { state: "attached" });
    await p.fill("#m-to", day); // first: the server's clock is ahead of this month
    await p.fill("#m-from", day);
    await p.waitForSelector("#m-totals tr");
    assert.equal(await p.getByRole("button", { name: /^Email to/ }).count(), 0, "nothing to email before making");
    await p.getByRole("button", { name: "Make" }).click();
    await p.getByRole("button", { name: "Email to me" }).waitFor();
  };
  let asked = [];
  p.on("dialog", (d) => { asked.push(d.message()); asked.length === 2 ? d.dismiss() : d.accept(); });
  await openMake();
  assert.equal(await p.getByRole("button", { name: "Email to acme" }).count(), 0, "the client has no email yet");
  await p.getByRole("button", { name: "Email to me" }).click();
  await p.waitForSelector("#m-status:has-text('Emailed to rosa@example.com')");
  assert.match(asked[0], /rosa@example\.com/);
  assert.ok((await sent("rosa@example.com")).some((m) => /^Workstub: acme, timesheet, report, invoice/.test(m.subject)));

  assert.equal((await server.api("PUT", "/v1/clients/acme", { email: "billing@acme.test", cc: ["ap@acme.test"] }, plan)).status, 200);
  await openMake();
  await p.getByRole("button", { name: "Email to acme" }).click(); // dismissed: nothing goes
  await p.getByRole("button", { name: "Email to acme" }).click();
  await p.waitForSelector("#m-status:has-text('Emailed to billing@acme.test')");
  for (const a of ["billing@acme\\.test", "ap@acme\\.test", "rosa@example\\.com"]) assert.match(asked[2], new RegExp(a));
  const copies = await sent("billing@acme.test");
  assert.equal(copies.length, 1, "the dismissed one wasn't sent");
  assert.deepEqual(copies[0].cc, ["ap@acme.test", "rosa@example.com"]);
  assert.equal(copies[0].replyTo, "rosa@example.com");
  const docs = (await server.api("GET", "/v1/documents", null, plan)).body.documents;
  assert.deepEqual(docs.slice(0, 2).map((d) => d.sent?.to), ["billing@acme.test", undefined]);
  assert.deepEqual(docs[2].sent.to, "rosa@example.com");
  assert.match(u.ws("documents").out, /sent to billing@acme\.test/);
  assert.deepEqual(p.errors, []);
  await p.close();

  // The command line sends the same way.
  const made = u.ws("make", "acme", "invoice", "--send", "client");
  assert.equal(made.code, 0, made.out);
  assert.match(made.out, /sent to billing@acme\.test, with you copied/);
  assert.equal((await sent("billing@acme.test")).length, 2);
  assert.equal(JSON.parse(u.ws("documents", "--json").out).documents[0].sent.to, "billing@acme.test", "made by the command, listed with the app's");

  // At most 50 sends a day per account.
  let ok = 0, last;
  for (let i = 0; i < 60; i++) {
    last = await server.api("POST", "/v1/documents", { client: "acme", from: day, to: day, make: ["timesheet"], send: "me" }, plan);
    if (last.status !== 200) break;
    ok++;
  }
  assert.equal(last.status, 429);
  assert.equal(ok, 47, "two were sent from the app and one by the command");
});

test("sign-in: wrong codes are limited, sessions expire", async () => {
  const u = user(server);
  u.ws("login", "kim@example.com");
  for (let i = 0; i < 5; i++) assert.match(u.ws("login", "--code", "000000").out, /isn't right/);
  assert.match(u.ws("login", "--code", "000000").out, /Too many wrong codes/);
  const real = (await lastMail("kim@example.com")).code;
  assert.notEqual(u.ws("login", "--code", real).code, 0, "a code must stop working after too many wrong tries");

  await signIn(server, u, "kim@example.com");
  assert.match(u.ws("login").out, /Signed in as kim@example.com/);
  assert.match(u.ws("plan").out, /no plan/);
  await server.advance(91 * DAY);
  assert.match(u.ws("plan").out, /Sign in first/);
  assert.match(u.ws("sync").out, /Sign in first/);
  assert.match(u.ws("status").out, /Sign in first/);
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
  const session = JSON.parse(readFileSync(join(u.env.WORKSTUB_HOME, "account.json"), "utf8")).session;
  assert.equal((await api("POST", "/api/stamp", { root: "a".repeat(64) }, session)).status, 401);
  assert.equal((await api("GET", "/v1/settings")).status, 401);
  assert.equal((await api("GET", "/v1/settings", null, session)).status, 200, "the API is for every account");
  assert.equal((await api("PUT", "/v1/clients/acme", {}, session)).status, 200);
  const day = server.now().toLocaleDateString("en-CA");
  assert.equal((await api("POST", "/v1/entries", { client: "acme", date: day, hours: 1, description: "Call" }, session)).status, 200);
  assert.equal((await api("POST", "/v1/documents", { client: "acme", from: day, to: day, preview: true }, session)).status, 200, "a preview is free");
  const made = await api("POST", "/v1/documents", { client: "acme", from: day, to: day }, session);
  assert.equal(made.status, 402, "making documents needs Professional");
  assert.match(made.body.error, /Professional/);
});
