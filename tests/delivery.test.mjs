// Scheduled delivery (Professional): one short email to the account owner per client and billing
// cycle, on the billing day less "send N days before", with the three documents attached. Never
// to the client. The numbers in it come from lib/stats.mjs, the same as the app's Analytics.
process.env.TZ = "America/Toronto";
import "./tmp.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { recordSession } from "./sample.mjs";
import { localBook } from "../lib/book-local.mjs";
import { summaryMail } from "../lib/paperwork.mjs";
import { api } from "../lib/api.mjs";
import { records } from "../server/records.mjs";
import { memoryBlobs, memoryStore } from "../server/fakes.mjs";

const dirs = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const fresh = () => { const d = mkdtempSync(join(tmpdir(), "ws-dlv-")); dirs.push(d); process.env.WORKSTUB_HOME = d; return d; };
const sha = (s) => createHash("sha256").update(s).digest("hex");
const EMAIL = "maya@example.com";

// An account with this computer's recorded work, all for Acme.
async function account(client, { now, profile = {} } = {}) {
  const raw = await localBook().recorded("2026-01-01", "2027-12-31");
  const store = memoryStore(), mails = [];
  const clock = { now: Date.parse(now) };
  const mail = async (to, subject, text, attachments = [], opts = {}) => { mails.push({ to, subject, text, attachments, ...opts }); };
  const rec = records({ store, blobs: memoryBlobs(), mail, now: () => clock.now, sign: () => "x", signBytes: () => "x".repeat(86), stamp: async () => null, bad: (m) => new Error(m) });
  for (const [m, list] of Object.entries(Object.groupBy(raw, (e) => e.date.slice(0, 7)))) await store.put(`entries#${sha(EMAIL)}#${m}`, Object.fromEntries(list.map((e) => [e.key, e])));
  const assignments = Object.fromEntries(raw.map((e) => [e.session, { client: "Acme", place: e.place, at: "2026-11-01T00:00:00Z" }]));
  await store.put(`acct#${sha(EMAIL)}`, { email: EMAIL, devices: {}, ledger: {}, config: { clients: { Acme: { opened: "2026-11-02T15:00:00Z", ...client } }, profile: { from: "Maya Lindqvist", tz: "America/Toronto", ...profile }, adjustments: {}, manual: {}, assignments, updated: "2026-11-01T00:00:00Z" } });
  const run = async (at) => { clock.now = Date.parse(at); await rec.deliver(EMAIL); };
  return { store, rec, mails, run, acct: () => store.get(`acct#${sha(EMAIL)}`) };
}

test("a cycle's invoice waits for its descriptions, up to 3 days, then goes out naming the days with none", async () => {
  fresh();
  recordSession({ id: "a", cwd: "/w/acme", start: "2026-12-01T09:00:00-05:00", minutes: 120 });
  recordSession({ id: "b", cwd: "/w/acme", start: "2026-12-09T09:00:00-05:00", minutes: 60, summary: false });
  const { mails, run, acct, store } = await account({ rate: 100, cycle: "month" });
  await run("2027-01-01T13:00:00Z");
  assert.equal(mails.length, 0, "a line has no description: not yet");
  assert.equal((await acct()).documents, undefined, "nothing made");
  await run("2027-01-03T13:00:00Z");
  assert.equal(mails.length, 0, "still waiting");
  // Described on the account: made and emailed at the next run.
  const a = await acct();
  a.config.adjustments = { "claude-code-b|2026-12-09": { description: "Added French invoices" } };
  await store.put(`acct#${sha(EMAIL)}`, a);
  await run("2027-01-03T14:00:00Z");
  assert.equal(mails.length, 1);
  assert.doesNotMatch(mails[0].text, /no description/);
});

test("after 3 days the invoice goes out anyway; the email says which days have no description", async () => {
  fresh();
  recordSession({ id: "b", cwd: "/w/acme", start: "2026-12-09T09:00:00-05:00", minutes: 60, summary: false });
  const { mails, run } = await account({ rate: 100, cycle: "month" });
  await run("2027-01-01T13:00:00Z");
  await run("2027-01-03T13:00:00Z");
  assert.equal(mails.length, 0);
  await run("2027-01-04T14:00:00Z");
  assert.equal(mails.length, 1);
  assert.match(mails[0].text, /^1 line has no description yet \(Dec 9\)\.$/m);
  assert.match(mails[0].html, /1 line has no description yet \(Dec 9\)/);
});

test("on the billing day: one email to the owner, the two documents, the total in the subject, a few stats, and the link to resend", async () => {
  fresh();
  recordSession({ id: "a", cwd: "/w/acme", start: "2026-12-01T09:00:00-05:00", minutes: 120 });
  recordSession({ id: "b", cwd: "/w/acme", start: "2026-12-09T09:00:00-05:00", minutes: 300 });
  recordSession({ id: "c", cwd: "/w/acme", start: "2026-12-09T15:00:00-05:00", minutes: 60 });
  const { mails, run, acct } = await account({ rate: 100, email: "ap@acme.example", cc: ["old@acme.example"], sendToClient: true, cycle: "month" });
  await run("2026-12-31T18:00:00Z");
  assert.equal(mails.length, 0, "not before the billing day");
  await run("2027-01-01T13:00:00Z");
  assert.equal(mails.length, 1);
  const [m] = mails;
  assert.equal(m.to, EMAIL, "only to the owner, whatever old settings said");
  assert.equal(m.cc, undefined);
  assert.equal(m.subject, "Acme · December · $800.00");
  assert.deepEqual(m.attachments.map((a) => a.name.replace(/\d{4}-\d{4}/, "N")).sort(), ["invoice-N.pdf", "timesheet-Acme-2026-12-01.xlsx"], "the two documents: no work report");
  assert.match(m.text, /^Attached: invoice \d{4}-\d{4} and timesheet, Dec 1 to Dec 31\.$/m);
  assert.doesNotMatch(m.text + m.html, /report/i);
  assert.match(m.text, /\$800\.00/);
  assert.match(m.text, /8 hours/);
  assert.match(m.text, /3 sessions/);
  assert.match(m.text, /2 days worked/);
  assert.match(m.text, /biggest day Dec 9 \(6 h\)/i);
  assert.match(m.text, /https:\/\/workstub\.dev\/app\?client=Acme&from=2026-12-01&to=2026-12-31#work/);
  assert.match(m.text, /^Resend documents: https:\/\/workstub\.dev\/app\?/m);
  assert.match(m.html, />Resend documents<\/a>/);
  assert.doesNotMatch(m.text + m.html, /Something to change|edit a description|the hours|look right/i, "invoiced work is locked: no invitation to edit it");
  assert.match(m.html, /\$800\.00/);
  assert.doesNotMatch(m.text + m.html, /approve|client copy|48 hours/i);
  // Listed with the documents, so the app can resend it; run again, nothing is sent twice.
  const a = await acct();
  assert.equal(a.documents.length, 1);
  assert.deepEqual([a.documents[0].from, a.documents[0].to, a.documents[0].sent.to], ["2026-12-01", "2026-12-31", EMAIL]);
  await run("2027-01-02T13:00:00Z");
  assert.equal(mails.length, 1);
});

test("work already on another invoice is left out of the cycle's documents; resent, they keep their own", async () => {
  fresh();
  recordSession({ id: "a", cwd: "/w/acme", start: "2026-12-01T09:00:00-05:00", minutes: 120 });
  recordSession({ id: "b", cwd: "/w/acme", start: "2026-12-09T09:00:00-05:00", minutes: 300 });
  const { rec, mails, run, acct } = await account({ rate: 100, cycle: "month" }, { now: "2026-12-02T15:00:00Z" });
  const call = api(rec.book(EMAIL), { now: () => new Date("2026-12-02T15:00:00Z") });
  const early = await call("POST", "/v1/documents", {}, { client: "Acme", from: "2026-12-01", to: "2026-12-01" });
  assert.equal(early.status, 200, JSON.stringify(early.body));
  assert.equal(early.body.document.number, "2026-0001");
  await run("2027-01-01T13:00:00Z");
  assert.equal(mails.length, 1);
  assert.equal(mails[0].subject, "Acme · December · $500.00", "Dec 1 is on 2026-0001");
  assert.deepEqual(mails[0].attachments.map((x) => x.name).filter((n) => n.startsWith("invoice")), ["invoice-2027-0002.pdf"], "the next number, not one given already");
  const d = (await acct()).documents.at(-1);
  assert.deepEqual(d.entries, ["claude-code-b|2026-12-09"]);
  assert.equal(d.number, "2027-0002");
  // Resent from the app: the same invoice, its own work, the other still left out.
  const again = await call("POST", "/v1/documents", {}, { client: "Acme", from: "2026-12-01", to: "2026-12-31" });
  assert.equal(again.body.document.number, "2027-0002");
  assert.deepEqual([again.body.document.entries, again.body.alreadyInvoiced], [["claude-code-b|2026-12-09"], 1]);
});

test("send N days before: early, covering work up to then; the next one starts where it stopped", async () => {
  fresh();
  recordSession({ id: "a", cwd: "/w/acme", start: "2026-12-10T09:00:00-05:00", minutes: 60 });
  recordSession({ id: "late", cwd: "/w/acme", start: "2026-12-30T09:00:00-05:00", minutes: 120 }); // after the cut
  const { mails, run } = await account({ rate: 50, currency: "USD", cycle: "month", sendDaysBefore: 3 }, {});
  await run("2026-12-29T13:00:00Z");
  assert.deepEqual(mails.map((m) => m.subject), ["Acme · December · US$50.00"], "November had no work: nothing was sent for it");
  assert.match(mails[0].text, /Nov 28 to Dec 28/, "from where November's delivery (with no work) stopped");
  await run("2027-01-29T13:00:00Z");
  assert.deepEqual(mails.map((m) => m.subject).at(-1), "Acme · January · US$100.00", "Dec 29 to Jan 28: the late-December session");
});

test("no rate: hours in the subject; cycle off: nothing is sent", async () => {
  fresh();
  recordSession({ id: "a", cwd: "/w/acme", start: "2026-12-08T09:00:00-05:00", minutes: 90 });
  const hours = await account({ cycle: "week" });
  await hours.run("2026-12-14T13:00:00Z");
  assert.deepEqual(hours.mails.map((m) => m.subject), ["Acme · Week of Dec 7 · 1.50 h"]);
  const off = await account({ rate: 100, cycle: "off" });
  await off.run("2027-03-01T13:00:00Z");
  assert.equal(off.mails.length, 0);
});

test("the email's words: totals per currency, never summed; taxes named under the total", () => {
  const list = [
    { key: "k1", kind: "recorded", session: "s1", date: "2026-12-02", recorded: 2, hours: 2, billable: true },
    { key: "m1", kind: "manual", date: "2026-12-03", recorded: null, hours: 1, billable: true },
  ];
  const period = { from: "2026-12-01T05:00:00.000Z", until: "2027-01-01T05:00:00.000Z", first: "2026-12-01", last: "2026-12-31", cycle: { kind: "month", from: "2026-12-01", to: "2026-12-31" } };
  const out = summaryMail({ name: "Acme", c: { rate: 100, currency: "EUR" }, me: { taxes: [{ name: "VAT", rate: 20 }] }, period, list, invoice: { number: "2026-0001", total: 360, subtotal: 300, currency: "EUR", taxes: [{ name: "VAT", rate: 20, amount: 60 }] } });
  assert.equal(out.subject, "Acme · December · €360.00");
  assert.match(out.text, /€300\.00 before taxes · VAT 20% €60\.00/);
  assert.match(out.text, /3 hours · 1 session · 2 days worked/);
  assert.match(out.text, /invoice 2026-0001/);
});
