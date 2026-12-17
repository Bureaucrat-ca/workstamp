// Billing accuracy, the way a user meets it: work recorded as the real hook records it, then entries and
// documents through the API, on this computer's book and on the account's. Concurrent sessions,
// idle time, work added by hand, midnight and period boundaries, time zones and rounding.
process.env.TZ = "America/Toronto";
import "./tmp.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { offsetAt, recordPayloads, recordSession, samplePayloads } from "./sample.mjs";
import { hook, systemOffset, workstub } from "./recorders.mjs";
import { unzipText } from "./unzip.mjs";
import { api } from "../lib/api.mjs";
import { localBook } from "../lib/book-local.mjs";
import { dayEntries } from "../lib/deliver.mjs";
import { device, fingerprint, recordKey, signEntry } from "../lib/keys.mjs";
import { sessions } from "../lib/sessions.mjs";
import { records } from "../server/records.mjs";
import { memoryBlobs, memoryStore } from "../server/fakes.mjs";

const dirs = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const fresh = () => { const d = mkdtempSync(join(tmpdir(), "ws-bill-")); dirs.push(d); process.env.WORKSTUB_HOME = d; return d; };
const sha = (s) => createHash("sha256").update(s).digest("hex");
const EMAIL = "maya@example.com";
const NOW = () => new Date("2027-04-01T15:00:00Z");

// A session with events at exactly these times (ISO), as the hook records them (tests/sample.mjs).
// times: event times (tool runs); { ms, hook } for another event (Stop, UserPromptSubmit).
function recordAt(id, cwd, times) {
  recordPayloads("claude-code", times.map((x, i) => {
    const t = typeof x === "number" ? x : x.ms;
    const hook = i === 0 ? "SessionStart" : x.hook ?? "PostToolUse";
    const p = { session_id: id, cwd, hook_event_name: hook, ...(hook === "PostToolUse" ? { tool_name: "Bash", tool_input: { command: "npm test" } } : {}) };
    return { ms: t, p, zone: offsetAt(t) };
  }));
}
// A stretch of the agent's work: the person's prompt, tool runs every 4 minutes, the reply's end.
const turn = (start, minutes) => { const ts = every(start, minutes); return [{ ms: ts[0], hook: "UserPromptSubmit" }, ...ts.slice(1, -1), { ms: ts.at(-1), hook: "Stop" }]; };
const every = (start, minutes, step = 4) => Array.from({ length: Math.floor(minutes / step) + 1 }, (_, i) => Date.parse(start) + i * step * 60e3);

const xlsxSheet = (b64) => unzipText(Buffer.from(b64, "base64"), "xl/worksheets/sheet1.xml");
// A column's numbers, the total row's (a formula with its value) last.
const column = (sheet, col) => [...sheet.matchAll(new RegExp(`<c r="${col}\\d+"[^>]*>(?:<f>[^<]*</f>)?<v>([-\\d.]+)</v>`, "g"))].map((m) => Number(m[1]));

// The two books, like tests/api.test.mjs: entries made on this computer, or the same entries
// synced to the account and read there in the account's time zone (as server/app.mjs does).
function accountOf(raw, tz = process.env.TZ) {
  const store = memoryStore();
  const rec = records({ store, blobs: memoryBlobs(), mail: async () => {}, now: () => NOW().getTime(), sign: () => "x", signBytes: () => "x", stamp: async () => null, bad: (m) => new Error(m) });
  const byMonth = Object.groupBy(raw, (e) => e.date.slice(0, 7));
  return { store, rec, ready: Promise.all(Object.entries(byMonth).map(([m, list]) => store.put(`entries#${sha(EMAIL)}#${m}`, Object.fromEntries(list.map((e) => [e.key, e]))))), tz };
}
const books = {
  local: async () => api(localBook(), { now: NOW }),
  account: async () => {
    const { rec, ready, tz } = accountOf(await localBook().recorded("2026-01-01", "2027-12-31"));
    await ready;
    const call = api(rec.book(EMAIL), { now: NOW });
    return (...a) => rec.inZone(tz, () => call(...a));
  },
};
const key = (e) => encodeURIComponent(e.key);
const entries = async (call, from, to, client) => (await call("GET", "/v1/entries", { from, to, ...(client ? { client } : {}) })).body.entries;
// At most 400 days per call (lib/api.mjs: checkRange): every date below falls in this year.
async function forClient(call, client, ids, from = "2026-09-01", to = "2027-08-31") {
  await call("PUT", `/v1/clients/${client}`, {}, { rate: 100 });
  for (const e of await entries(call, from, to)) if (ids.some((id) => e.session?.endsWith(`-${id}`))) {
    const r = await call("PATCH", `/v1/entries/${key(e)}`, {}, { client });
    assert.equal(r.status, 200, JSON.stringify(r.body));
  }
}
const preview = async (call, client, from, to) => (await call("POST", "/v1/documents", {}, { client, from, to, preview: true })).body;

for (const [where, open] of Object.entries(books)) {
  describe(`billing on ${where === "local" ? "this computer" : "the account"}`, () => {
    test("1. concurrent sessions: the same minutes are billed once per client, and each shows what it ran alongside", async () => {
      fresh();
      recordSession({ id: "alpha", cwd: "/work/a", start: "2026-12-08T10:00:00-05:00", minutes: 60 });
      recordSession({ id: "beta", cwd: "/work/a2", start: "2026-12-08T10:30:00-05:00", minutes: 60 });
      recordSession({ id: "gamma", cwd: "/work/b", start: "2026-12-08T10:15:00-05:00", minutes: 30 });
      recordSession({ id: "later", cwd: "/work/a", start: "2026-12-08T14:00:00-05:00", minutes: 30 });
      const call = await open();
      await forClient(call, "Alder", ["alpha", "beta", "later"]);
      await forClient(call, "Birch", ["gamma"]);
      const list = await entries(call, "2026-12-08", "2026-12-08");
      const by = Object.fromEntries(list.map((e) => [e.session.split("-").pop(), e]));
      assert.deepEqual(by.alpha.overlaps.sort(), [by.beta.short, by.gamma.short].sort(), "alpha ran alongside beta (same client) and gamma (another client)");
      assert.deepEqual(by.beta.overlaps.sort(), [by.alpha.short, by.gamma.short].sort());
      assert.deepEqual(by.gamma.overlaps.sort(), [by.alpha.short, by.beta.short].sort());
      assert.deepEqual(by.later.overlaps, []);
      // The same minutes are billed once per client: beta's half hour alongside alpha is alpha's,
      // so Alder's total is the union of the time (10:00 to 11:30, then 14:00 to 14:30), not 2.5 h.
      // gamma is another client's: its time alongside alpha stays its own.
      assert.equal(by.alpha.hours, 1);
      assert.equal(by.beta.recorded, 1, "recorded as it ran");
      assert.equal(by.beta.hours, 0.5);
      assert.equal(by.beta.shared, 0.5);
      assert.equal(by.gamma.hours, 0.5);
      assert.equal(by.alpha.shared, undefined);
      const alder = await preview(call, "Alder", "2026-12-08", "2026-12-08");
      assert.equal(alder.hours, 2);
      assert.equal(alder.hours, alder.lines.reduce((a, e) => a + e.hours, 0));
      assert.ok(alder.lines.find((e) => e.session.endsWith("alpha")).overlaps.length === 2, "the preview's lines carry it too");
    });

    test("1b. only time actually worked at once is shared: a session's idle hours leave room for another's", async () => {
      fresh();
      // long: 10:00-10:30, then nothing until 14:00-14:30. middle: 11:00-12:00, inside long's first-to-last.
      recordPayloads("claude-code", [
        ...samplePayloads({ id: "long", cwd: "/work/a", start: "2026-12-09T10:00:00-05:00", minutes: 30 }),
        ...samplePayloads({ id: "long", cwd: "/work/a", start: "2026-12-09T14:00:00-05:00", minutes: 30 }),
      ]);
      recordSession({ id: "middle", cwd: "/work/a2", start: "2026-12-09T11:00:00-05:00", minutes: 60 });
      const call = await open();
      await forClient(call, "Alder", ["long", "middle"]);
      const by = Object.fromEntries((await entries(call, "2026-12-09", "2026-12-09")).map((e) => [e.session.split("-").pop(), e]));
      assert.equal(by.long.hours, 1);
      assert.equal(by.middle.hours, 1, "nothing of long's ran 11:00-12:00");
      assert.equal(by.middle.shared, undefined);
      assert.deepEqual(by.middle.overlaps, []);
      assert.equal((await preview(call, "Alder", "2026-12-09", "2026-12-09")).hours, 2);
    });

    test("1c. work already billed without Workstub: marked billed, it is locked and left out of invoices, and can be unmarked", async () => {
      fresh();
      recordSession({ id: "nov", cwd: "/work/a", start: "2026-11-25T10:00:00-05:00", minutes: 60 });
      recordSession({ id: "dec", cwd: "/work/a", start: "2026-12-02T10:00:00-05:00", minutes: 60 });
      const call = await open();
      await forClient(call, "Alder", ["nov", "dec"]);
      const r = await call("POST", "/v1/documents/billed", {}, { client: "Alder", from: "2026-11-01", to: "2026-11-30", reference: "INV-42" });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      const doc = r.body.document;
      assert.equal(doc.markedBilled, true);
      assert.equal(doc.reference, "INV-42");
      assert.deepEqual(doc.files, []);
      assert.equal(doc.hours, 1);
      const nov = (await entries(call, "2026-11-25", "2026-11-25"))[0];
      assert.equal(nov.invoice?.id, doc.id, "on it like on an invoice");
      assert.equal((await call("PATCH", `/v1/entries/${key(nov)}`, {}, { hours: 2 })).status, 409, "locked");
      const p = await preview(call, "Alder", "2026-11-01", "2026-12-31");
      assert.equal(p.alreadyInvoiced, 1);
      assert.equal(p.hours, 1, "only December's");
      assert.ok((await call("GET", "/v1/documents")).body.documents.some((d) => d.id === doc.id && d.markedBilled));
      assert.equal((await call("POST", "/v1/documents/billed", {}, { client: "Alder", from: "2026-11-01", to: "2026-11-30" })).status, 409, "nothing left to mark");
      assert.equal((await call("DELETE", `/v1/documents/${doc.id}`)).status, 200);
      assert.equal((await entries(call, "2026-11-25", "2026-11-25"))[0].invoice, null, "unmarked: unbilled again");
      assert.equal((await preview(call, "Alder", "2026-11-01", "2026-12-31")).hours, 2);
    });

    test("1d. a fixed fee's days marked billed are not invoiced again; a real invoice can't be deleted", async () => {
      fresh();
      recordSession({ id: "nov", cwd: "/work/r", start: "2026-11-25T10:00:00-05:00", minutes: 60 });
      const call = await open();
      await call("PUT", "/v1/clients/Northwind", {}, { feePerYear: 400000, currency: "CAD" });
      await call("PATCH", "/v1/settings", {}, { name: "Maya Consulting" });
      for (const e of await entries(call, "2026-11-25", "2026-11-25")) await call("PATCH", `/v1/entries/${key(e)}`, {}, { client: "Northwind" });
      const r = await call("POST", "/v1/documents/billed", {}, { client: "Northwind", from: "2026-11-24", to: "2026-11-30" });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.equal(r.body.document.subtotal, 7777.78, "7/30 of a month's fee");
      assert.equal((await preview(call, "Northwind", "2026-11-01", "2026-11-30")).subtotal, 25555.56, "Nov 1 to 23: 23/30");
      const made = await call("POST", "/v1/documents", {}, { client: "Northwind", from: "2026-11-01", to: "2026-11-23", make: ["invoice"] });
      assert.equal(made.status, 200, JSON.stringify(made.body));
      assert.equal((await call("DELETE", `/v1/documents/${made.body.document.id}`)).status, 409);
    });

    test("1e. a line with no description is a check before billing: previews list it, an invoice waits for it", async () => {
      fresh();
      recordSession({ id: "said", cwd: "/work/a", start: "2026-12-09T10:00:00-05:00", minutes: 60, summary: false });
      recordSession({ id: "unsaid", cwd: "/work/a", start: "2026-12-09T13:00:00-05:00", minutes: 60, summary: false });
      const call = await open();
      await forClient(call, "Alder", ["said", "unsaid"]);
      const by = Object.fromEntries((await entries(call, "2026-12-09", "2026-12-09")).map((e) => [e.session.split("-").pop(), e]));
      await call("PATCH", "/v1/settings", {}, { name: "Maya Consulting" });
      await call("PATCH", `/v1/entries/${key(by.said)}`, {}, { description: "Fixed the deploy script" });
      const range = { client: "Alder", from: "2026-12-09", to: "2026-12-09" };
      assert.deepEqual((await preview(call, "Alder", "2026-12-09", "2026-12-09")).undescribed, [by.unsaid.key]);
      const refused = await call("POST", "/v1/documents", {}, { ...range, make: ["invoice"] });
      assert.equal(refused.status, 409, JSON.stringify(refused.body));
      assert.match(refused.body.error, /no description/);
      assert.equal((await call("POST", "/v1/documents", {}, { ...range, make: ["timesheet"] })).status, 200, "a timesheet isn't billing");
      await call("PATCH", `/v1/entries/${key(by.unsaid)}`, {}, { description: "Added French invoices" });
      assert.deepEqual((await preview(call, "Alder", "2026-12-09", "2026-12-09")).undescribed, []);
      assert.equal((await call("POST", "/v1/documents", {}, { ...range, make: ["invoice"] })).status, 200);
    });

    test("1f. a client's max hours per cycle: lines in date order, the one crossing it cut, the rest over the limit", async () => {
      fresh();
      recordSession({ id: "one", cwd: "/work/a", start: "2026-12-01T10:00:00-05:00", minutes: 60 });
      recordSession({ id: "two", cwd: "/work/a", start: "2026-12-02T10:00:00-05:00", minutes: 90 });
      recordSession({ id: "three", cwd: "/work/a", start: "2026-12-03T10:00:00-05:00", minutes: 60 });
      recordSession({ id: "jan", cwd: "/work/a", start: "2027-01-04T10:00:00-05:00", minutes: 60 });
      const call = await open();
      await forClient(call, "Alder", ["one", "two", "three", "jan"]);
      assert.equal((await call("PUT", "/v1/clients/Alder", {}, { maxHours: 2 })).status, 200);
      assert.equal((await call("GET", "/v1/clients/Alder")).body.maxHours, 2);
      const by = Object.fromEntries((await entries(call, "2026-12-01", "2027-01-31")).map((e) => [e.session.split("-").pop(), e]));
      assert.deepEqual([by.one.hours, by.two.hours, by.three.hours, by.jan.hours], [1, 1, 0, 1], "2 h in December; January is a new cycle");
      assert.deepEqual([by.one.over, by.two.over, by.three.over, by.jan.over], [undefined, 0.5, 1, undefined]);
      assert.equal(by.three.recorded, 1, "still recorded");
      // A day alone is cut the same: the cycle's earlier days count.
      assert.equal((await entries(call, "2026-12-03", "2026-12-03"))[0].hours, 0);
      assert.equal((await preview(call, "Alder", "2026-12-01", "2026-12-31")).hours, 2);
      // No cap: all of it.
      assert.equal((await call("PUT", "/v1/clients/Alder", {}, { maxHours: null })).status, 200);
      assert.equal((await preview(call, "Alder", "2026-12-01", "2026-12-31")).hours, 3.5);
    });

    test("1e. entries of no time are not listed: none recorded, or all of it billed by another session; not billable ones are", async () => {
      fresh();
      // blip: 30 minutes on the 10th, then one prompt on the 11th, hours later: nothing recorded that day.
      recordPayloads("claude-code", [
        ...samplePayloads({ id: "blip", cwd: "/work/a", start: "2026-12-10T10:00:00-05:00", minutes: 30 }),
        ...samplePayloads({ id: "blip", cwd: "/work/a", start: "2026-12-11T09:00:00-05:00", minutes: 0 }).slice(0, 1),
      ]);
      // inner runs while outer works, for the same client: all its time is outer's.
      recordSession({ id: "outer", cwd: "/work/a", start: "2026-12-10T14:00:00-05:00", minutes: 60 });
      recordSession({ id: "inner", cwd: "/work/a2", start: "2026-12-10T14:20:00-05:00", minutes: 20 });
      recordSession({ id: "aside", cwd: "/work/a3", start: "2026-12-10T17:00:00-05:00", minutes: 30 });
      const call = await open();
      await forClient(call, "Alder", ["blip", "outer", "inner", "aside"]);
      const aside = (await entries(call, "2026-12-10", "2026-12-10")).find((e) => e.session.endsWith("aside"));
      await call("PATCH", `/v1/entries/${key(aside)}`, {}, { billable: false });
      const list = await entries(call, "2026-12-10", "2026-12-11");
      const ids = list.map((e) => `${e.session.split("-").pop()} ${e.date}`).sort();
      assert.deepEqual(ids, ["aside 2026-12-10", "blip 2026-12-10", "outer 2026-12-10"]);
      assert.equal(list.find((e) => e.session.endsWith("aside")).billable, false);
    });

    test("1g. a few seconds of work: listed, and counted in the client's day, never dropped for rounding to 0.00 h", async () => {
      fresh();
      // long: 7 min 22.8 s (0.123 h, 0.12 to 2 decimals); blip: 10 s (0.00 to 2 decimals).
      const T = Date.parse("2026-12-15T10:00:00-05:00"), T2 = Date.parse("2026-12-15T11:00:00-05:00");
      recordAt("long", "/work/a", [T, T + 442_800]);
      recordAt("blip", "/work/a2", [T2, T2 + 10_000]);
      const call = await open();
      await forClient(call, "Alder", ["long", "blip"]);
      const list = await entries(call, "2026-12-15", "2026-12-15");
      const blip = list.find((e) => e.session.endsWith("blip"));
      assert.ok(blip, "the 10 seconds are listed");
      assert.equal(blip.recordedMs, 10_000);
      // Exactly 0.126 h together: the day rounds to 0.25 h, not to 0 from 0.12 + 0.00.
      assert.equal((await preview(call, "Alder", "2026-12-15", "2026-12-15")).hours, 0.25);
    });

    test("2. idle time: a pause of the person's over ten minutes is left out entirely, however long the session stays open", async () => {
      fresh();
      // 28 minutes of work, 3.5 hours with nothing, 20 minutes, then an 11-minute pause and 8 more.
      recordAt("idle", "/work/a", [...turn("2026-12-09T09:00:00-05:00", 30), ...turn("2026-12-09T13:00:00-05:00", 20), ...turn("2026-12-09T13:31:00-05:00", 8)]);
      const call = await open();
      await forClient(call, "Alder", ["idle"]);
      const [e] = await entries(call, "2026-12-09", "2026-12-09", "Alder");
      assert.equal(e.recorded, Math.round((56 / 60) * 100) / 100, "28 + 20 + 8 minutes; the 3.5-hour and 11-minute gaps are not counted");
      assert.equal(e.hours, 1);
      assert.equal((await preview(call, "Alder", "2026-12-09", "2026-12-09")).hours, 1);
    });

    test("3. work added by hand on a day with recorded work: both lines are shown, the total is their sum", async () => {
      fresh();
      recordSession({ id: "alpha", cwd: "/work/a", start: "2026-12-10T10:00:00-05:00", minutes: 60 });
      const call = await open();
      await forClient(call, "Alder", ["alpha"]);
      const m = await call("POST", "/v1/entries", {}, { client: "Alder", date: "2026-12-10", hours: 1, description: "Call about the launch" });
      assert.equal(m.status, 200);
      const p = await preview(call, "Alder", "2026-12-10", "2026-12-10");
      assert.deepEqual(p.lines.map((e) => [e.kind, e.hours]).sort(), [["manual", 1], ["recorded", 1]]);
      assert.equal(p.hours, 2);
    });

    test("4. a session crossing midnight at a month's end: split at midnight, one hour in each month's invoice, nothing lost", async () => {
      fresh();
      recordSession({ id: "late", cwd: "/work/a", start: "2026-11-30T23:00:00-05:00", minutes: 120 });
      const call = await open();
      await forClient(call, "Alder", ["late"]);
      const list = await entries(call, "2026-11-01", "2026-12-31", "Alder");
      assert.deepEqual(list.map((e) => [e.date, e.recorded, e.hours]), [["2026-11-30", 1, 1], ["2026-12-01", 1, 1]]);
      const [s] = sessions();
      assert.equal(list.reduce((a, e) => a + e.recorded, 0), s.active / 36e5, "the days add up to the session");
      assert.equal((await preview(call, "Alder", "2026-11-01", "2026-11-30")).hours, 1);
      assert.equal((await preview(call, "Alder", "2026-12-01", "2026-12-31")).hours, 1);
      const nov = await call("POST", "/v1/documents", {}, { client: "Alder", from: "2026-11-01", to: "2026-11-30", make: ["timesheet"] });
      assert.equal(nov.status, 200, JSON.stringify(nov.body));
      assert.deepEqual(nov.body.document.entries, [list[0].key]);
    });

    test("5. daylight saving: hours are real elapsed time across fall-back and spring-forward, on the local day", async () => {
      fresh();
      recordSession({ id: "fall", cwd: "/work/a", start: "2026-11-01T00:30:00-04:00", minutes: 180 }); // 00:30 EDT to 02:30 EST
      recordSession({ id: "spring", cwd: "/work/a", start: "2027-03-14T01:30:00-05:00", minutes: 60 }); // 01:30 EST to 03:30 EDT
      const call = await open();
      await forClient(call, "Alder", ["fall", "spring"]);
      const list = await entries(call, "2026-10-01", "2027-03-31", "Alder");
      assert.deepEqual(list.map((e) => [e.date, e.recorded]), [["2026-11-01", 3], ["2027-03-14", 1]]);
      assert.equal((await preview(call, "Alder", "2026-11-01", "2026-11-30")).hours, 3);
      assert.equal((await preview(call, "Alder", "2026-10-01", "2026-10-31")).hours, 0);
      assert.equal((await preview(call, "Alder", "2027-03-01", "2027-03-31")).hours, 1);
    });

    test("6. rounding: each line's amount is rounded, and the subtotal, taxes and total are what the lines show", async () => {
      fresh();
      for (const [i, id] of ["a1", "a2", "a3"].entries()) recordSession({ id, cwd: "/work/a", start: `2026-12-1${i + 4}T10:00:00-05:00`, minutes: 15 });
      recordSession({ id: "odd", cwd: "/work/a", start: "2026-12-17T10:00:00-05:00", minutes: 15 });
      const call = await open();
      await call("PATCH", "/v1/settings", {}, { name: "Maya Lindqvist", taxes: [{ name: "GST", rate: 5 }, { name: "QST", rate: 9.975 }] });
      await forClient(call, "Alder", ["a1", "a2", "a3"]);
      await call("PUT", "/v1/clients/Alder", {}, { rate: 85.5 });
      await forClient(call, "Odd", ["odd"]);
      await call("PUT", "/v1/clients/Odd", {}, { rate: 4.02 }); // 0.25 h × 4.02 = 1.005 in floating point
      for (const [client, lines] of [["Alder", 3], ["Odd", 1]]) {
        const made = await call("POST", "/v1/documents", {}, { client, from: "2026-12-14", to: "2026-12-17", make: ["timesheet", "invoice"] });
        assert.equal(made.status, 200, JSON.stringify(made.body));
        const inv = JSON.parse(Buffer.from(made.body.files.find((f) => f.name.endsWith(".json")).data, "base64"));
        const cents = (n) => Math.round(n * 100);
        assert.equal(inv.lines.length, lines);
        assert.equal(cents(inv.subtotal), inv.lines.reduce((a, l) => a + cents(l.amount), 0), `${client}: subtotal is the sum of the lines shown`);
        assert.equal(cents(inv.total), cents(inv.subtotal) + inv.taxes.reduce((a, t) => a + cents(t.amount), 0), `${client}: total is subtotal plus taxes shown`);
        const sheet = xlsxSheet(made.body.files.find((f) => f.name.endsWith(".xlsx")).data);
        const amounts = column(sheet, "K");
        assert.deepEqual(amounts.slice(0, -1).map(cents), inv.lines.map((l) => cents(l.amount)), `${client}: the timesheet's lines are the invoice's`);
        assert.equal(cents(amounts.at(-1)), cents(inv.subtotal), `${client}: the timesheet's total is the invoice's subtotal`);
        assert.equal(made.body.document.subtotal, inv.subtotal);
      }
    });
  });
}

describe("time zones between this computer and the account", () => {
  test("the account in another time zone puts each entry in the same day and period as this computer", async () => {
    fresh();
    recordSession({ id: "late", cwd: "/work/a", start: "2026-11-30T23:00:00-05:00", minutes: 120 });
    const raw = await localBook().recorded("2026-11-01", "2026-12-31");
    const { rec, ready } = accountOf(raw);
    await ready;
    const call = api(rec.book(EMAIL), { now: NOW });
    const inVancouver = (...a) => rec.inZone("America/Vancouver", () => call(...a));
    await forClient(inVancouver, "Alder", ["late"]);
    assert.equal((await preview(inVancouver, "Alder", "2026-11-01", "2026-11-30")).hours, 1);
    assert.equal((await preview(inVancouver, "Alder", "2026-12-01", "2026-12-31")).hours, 1);
  });

  test("the hook records the computer's UTC offset with each event; it stays on the computer", async () => {
    const home = fresh();
    hook("claude-code", { session_id: "z", cwd: "/work/a", hook_event_name: "SessionStart" }, { ...process.env, WORKSTUB_NOW: "", WORKSTUB_OFFSET: "" });
    hook("claude-code", { session_id: "z", cwd: "/work/a", hook_event_name: "UserPromptSubmit", prompt: "x" }, { ...process.env, WORKSTUB_NOW: "", WORKSTUB_OFFSET: "" });
    // Five minutes of work, so the day has time recorded and makes an entry.
    hook("claude-code", { session_id: "z", cwd: "/work/a", hook_event_name: "Stop" }, { ...process.env, WORKSTUB_NOW: new Date(Date.now() + 5 * 60_000).toISOString(), WORKSTUB_OFFSET: "" });
    const [s] = sessions();
    const line = JSON.parse(readFileSync(s.path, "utf8").split("\n")[0]);
    assert.equal(line.z, systemOffset());
    assert.ok(s.chain.ok);
    const [entry] = dayEntries(s);
    assert.ok(!JSON.stringify(entry).includes(line.z) && !("z" in entry), "entries (what syncs) carry the day, not the offset");
    void home;
  });

  test("travelling: entry days and your changes stay where the work was recorded", async () => {
    fresh();
    recordSession({ id: "late", cwd: "/work/a", start: "2026-11-30T21:30:00-05:00", minutes: 120 }); // 21:30 to 23:30 in Toronto
    recordSession({ id: "flight", cwd: "/work/a", start: "2026-12-02T23:30:00-05:00", minutes: 60 }); // 23:30 to 00:30, the night before the flight
    const call = api(localBook(), { now: NOW });
    await forClient(call, "Alder", ["late", "flight"]);
    const [late] = await entries(call, "2026-11-30", "2026-11-30", "Alder");
    await call("PATCH", `/v1/entries/${key(late)}`, {}, { billable: false });
    const before = (await entries(call, "2026-11-01", "2026-12-31", "Alder")).map((e) => [e.date, e.recorded, e.billable]);
    assert.deepEqual(before, [["2026-11-30", 2, false], ["2026-12-02", 0.5, true], ["2026-12-03", 0.5, true]]);
    for (const tz of ["Europe/Paris", "Asia/Tokyo", "Pacific/Honolulu"]) {
      process.env.TZ = tz;
      try { assert.deepEqual((await entries(call, "2026-11-01", "2026-12-31", "Alder")).map((e) => [e.date, e.recorded, e.billable]), before, tz); }
      finally { process.env.TZ = "America/Toronto"; }
    }
  });

  test("travelling mid-session: each event keeps the day of the zone it was recorded in", async () => {
    fresh();
    // 23:40 to 23:56 in Toronto, then the computer's zone becomes Vancouver's: 22:00 to 22:20 there,
    // which is past midnight in Toronto.
    recordAt("move", "/work/a", every("2026-12-04T23:40:00-05:00", 16));
    process.env.TZ = "America/Vancouver";
    try { recordAt("move", "/work/a", every("2026-12-04T22:00:00-07:00", 20)); } finally { process.env.TZ = "America/Toronto"; }
    const days = dayEntries(sessions()[0]).map((e) => [e.date, Math.round(e.recorded / 6e4)]);
    assert.deepEqual(days, [["2026-12-04", 40]], "all on Dec 4, where it was recorded, though it ran past midnight in Toronto");
  });

  test("sessions recorded before the offset was kept follow the computer's zone, as before", async () => {
    fresh();
    recordSession({ id: "old", cwd: "/work/a", start: "2026-11-30T21:30:00-05:00", minutes: 120, zone: false });
    assert.ok(!("z" in JSON.parse(readFileSync(sessions()[0].path, "utf8").split("\n")[0])));
    assert.deepEqual(dayEntries(sessions()[0]).map((e) => e.date), ["2026-11-30"]);
    process.env.TZ = "Europe/Paris";
    try { assert.deepEqual(dayEntries(sessions()[0]).map((e) => e.date), ["2026-12-01"]); } finally { process.env.TZ = "America/Toronto"; }
  });

  test("travelling: a session synced again from another time zone replaces its entries, it isn't billed twice", async () => {
    fresh();
    // Recorded before offsets were kept, so its days move with the computer's zone.
    recordSession({ id: "late", cwd: "/work/a", start: "2026-11-30T21:30:00-05:00", minutes: 120, zone: false }); // 21:30 to 23:30 in Toronto
    recordKey({ make: true });
    const d = device(), me = { id: d.id, public: d.publicKey }, keyfp = fingerprint(recordKey().key);
    const { rec } = accountOf([]);
    const send = (s) => rec.saveSession(EMAIL, { device: me, keyfp, session: { id: s.id, head: s.chain.head }, blob: Buffer.from("x").toString("base64"), entries: dayEntries(s).map((entry) => ({ entry, sig: signEntry(entry, d) })) });
    await send(sessions()[0]);
    const before = await rec.book(EMAIL).recorded("2026-11-01", "2026-12-31");
    assert.deepEqual(before.map((e) => e.date), ["2026-11-30"]);
    process.env.TZ = "Europe/Paris"; // the same session is 03:30 to 05:30 on Dec 1 here
    try { await send(sessions()[0]); } finally { process.env.TZ = "America/Toronto"; }
    const after = await rec.book(EMAIL).recorded("2026-11-01", "2026-12-31");
    assert.deepEqual(after.map((e) => e.date), ["2026-12-01"], "the earlier day's entry is gone");
    assert.equal(after.reduce((a, e) => a + e.recorded, 0), sessions()[0].active);
  });

  test("the account's time zone changing between deliveries doesn't make a sliver period that bills a day twice", async () => {
    fresh();
    recordSession({ id: "a", cwd: "/work/a", start: "2026-12-06T10:00:00-05:00", minutes: 60 }); // a Sunday
    recordSession({ id: "b", cwd: "/work/a", start: "2026-12-09T10:00:00-05:00", minutes: 60 });
    const raw = await localBook().recorded("2026-11-01", "2026-12-31");
    const store = memoryStore(), mails = [];
    let now = Date.parse("2026-12-08T15:00:00Z");
    const rec = records({ store, blobs: memoryBlobs(), mail: async (to, subject) => { mails.push(subject); }, now: () => now, sign: () => "x", signBytes: () => "x".repeat(86), stamp: async () => null, bad: (m) => new Error(m) });
    for (const m of ["2026-11", "2026-12"]) await store.put(`entries#${sha(EMAIL)}#${m}`, Object.fromEntries(raw.filter((e) => e.date.startsWith(m)).map((e) => [e.key, e])));
    const assignments = Object.fromEntries(raw.map((e) => [e.session, { client: "Alder", place: e.place, at: "2026-11-01T00:00:00Z" }]));
    const profile = { from: "Maya", tz: "America/Toronto" };
    await store.put(`acct#${sha(EMAIL)}`, { email: EMAIL, devices: {}, ledger: {}, config: { clients: { Alder: { rate: 100, opened: "2026-11-30T15:00:00Z", cycle: "week" } }, profile, adjustments: {}, manual: {}, assignments, updated: "2026-11-01T00:00:00Z" } });
    await rec.deliver(EMAIL);
    const a = await store.get(`acct#${sha(EMAIL)}`);
    a.config.profile.tz = "America/Vancouver"; // a setting changed on a computer out west
    await store.put(`acct#${sha(EMAIL)}`, a);
    now = Date.parse("2026-12-15T15:00:00Z");
    await rec.deliver(EMAIL);
    const periods = (await store.get(`acct#${sha(EMAIL)}`)).ledger.Alder.invoice.periods;
    assert.deepEqual(mails, ["Alder · Week of Nov 30 · $100.00", "Alder · Week of Dec 7 · $100.00"], mails.join("\n"));
    assert.equal(periods.length, 2, JSON.stringify(periods));
  });
});

test("delivered periods keep their days: the next period starts where the last stopped, even after the account's zone moves 14 hours", async () => {
  fresh();
  recordSession({ id: "sun", cwd: "/work/a", start: "2026-12-06T10:00:00-05:00", minutes: 60 }); // Sunday, the week's last day
  recordSession({ id: "mon", cwd: "/work/a", start: "2026-12-07T10:00:00-05:00", minutes: 30 }); // Monday, the next week
  const raw = await localBook().recorded("2026-11-01", "2026-12-31");
  const store = memoryStore(), mails = [];
  let now = Date.parse("2026-12-08T15:00:00Z");
  const rec = records({ store, blobs: memoryBlobs(), mail: async (to, subject) => { mails.push(`${to}: ${subject}`); }, now: () => now, sign: () => "x", signBytes: () => "x".repeat(86), stamp: async () => null, bad: (m) => new Error(m) });
  await store.put(`entries#${sha(EMAIL)}#2026-12`, Object.fromEntries(raw.map((e) => [e.key, e])));
  const assignments = Object.fromEntries(raw.map((e) => [e.session, { client: "Alder", place: e.place, at: "2026-11-01T00:00:00Z" }]));
  await store.put(`acct#${sha(EMAIL)}`, { email: EMAIL, devices: {}, ledger: {}, config: { clients: { Alder: { rate: 100, email: "ap@alder.example", sendToClient: true, opened: "2026-11-30T15:00:00Z", cycle: "week" } }, profile: { from: "Maya", tz: "America/Toronto" }, adjustments: {}, manual: {}, assignments, updated: "2026-11-01T00:00:00Z" } });
  await rec.deliver(EMAIL);
  assert.deepEqual(mails, [`${EMAIL}: Alder · Week of Nov 30 · $100.00`], "Sunday's hour; Monday's half hour is next week's");
  const a = await store.get(`acct#${sha(EMAIL)}`);
  a.config.profile.tz = "Asia/Tokyo"; // fourteen hours ahead of Toronto
  await store.put(`acct#${sha(EMAIL)}`, a);
  now = Date.parse("2026-12-10T16:00:00Z");
  await rec.deliver(EMAIL);
  assert.equal(mails.length, 1, "nothing to the client, ever, and nothing new yet");
  now = Date.parse("2026-12-15T16:00:00Z");
  await rec.deliver(EMAIL);
  assert.deepEqual(mails.slice(1), [`${EMAIL}: Alder · Week of Dec 7 · $50.00`], "the next week starts on Monday, Dec 7, not a day later");
});

test("the hours' amount is the invoice's subtotal, each line rounded; sessions at the same time are pointed out", async () => {
  const dir = fresh();
  for (const [i, id] of ["a1", "a2", "a3"].entries()) recordSession({ id, cwd: "/work/a", start: `2026-12-1${i + 4}T10:00:00-05:00`, minutes: 15 });
  recordSession({ id: "other", cwd: "/work/b", start: "2026-12-14T10:05:00-05:00", minutes: 8 });
  const ws = (...a) => workstub(a, { cwd: dir, env: { ...process.env, WORKSTUB_API: "http://127.0.0.1:9" } });
  for (const id of ["a1", "a2", "a3"]) assert.equal(ws("assign", `claude-code-${id}`, "Alder").status, 0);
  const call = api(localBook(), { now: () => new Date("2026-12-16T15:00:00Z") });
  assert.equal((await call("PUT", "/v1/clients/Alder", {}, { rate: 85.5 })).status, 200);
  const r = await call("POST", "/v1/documents", {}, { client: "Alder", from: "2026-12-14", to: "2026-12-20", preview: true });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.subtotal, 64.14, "3 × 21.38, as the invoice shows, not 0.75 × 85.5 = 64.13");
  const day = (await call("GET", "/v1/entries", { from: "2026-12-14", to: "2026-12-14" })).body.entries;
  assert.ok(day.find((e) => e.client === "Alder").overlaps.length === 1);
  assert.ok(day.find((e) => e.client === null).overlaps.length === 1);
});
