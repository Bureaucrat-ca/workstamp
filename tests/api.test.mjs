// The API (lib/api.mjs), run the same way against both books: this computer's files (free) and
// an account on the server (Professional). Sessions are recorded as the real hook records them (tests/sample.mjs).
process.env.TZ = "America/Toronto";
import "./tmp.mjs";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { recordSession } from "./sample.mjs";
import { api } from "../lib/api.mjs";
import { localBook } from "../lib/book-local.mjs";
import { records } from "../server/records.mjs";
import { memoryBlobs, memoryStore } from "../server/fakes.mjs";
import { createHash } from "node:crypto";
import { device } from "../lib/keys.mjs";
import { execFileSync } from "node:child_process";
import { generateKeyPairSync, sign } from "node:crypto";
import { checkSeal, seal } from "../site/seal.js";
import { mcpResponse } from "../server/mcp.mjs";

const flat = (s) => s.replace(/[\s\u00a0\u202f]+/g, " ");
const pdfText = (buf) => flat(execFileSync("pdftotext", ["-layout", "-", "-"], { input: buf }).toString());

const dirs = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

// Two sessions in Alderbrook's folder: Dec 8 (50 min) and Dec 9 (95 min), one elsewhere, and one
// more in Alderbrook's folder in January.
function recordWork() {
  const home = mkdtempSync(join(tmpdir(), "ws-api-"));
  dirs.push(home);
  process.env.WORKSTUB_HOME = home;
  recordSession({ id: "alpha", cwd: "/work/alder/app", start: "2026-12-08T10:00:00-05:00", minutes: 50, files: ["src/cart.ts"] });
  recordSession({ id: "beta", cwd: "/work/alder/app", start: "2026-12-09T13:00:00-05:00", minutes: 95, files: ["src/api.ts"] });
  recordSession({ id: "gamma", cwd: "/work/other", start: "2026-12-09T09:00:00-05:00", minutes: 30 });
  recordSession({ id: "delta", cwd: "/work/alder/app", start: "2027-01-05T10:00:00-05:00", minutes: 20 });
  device(); // this computer's id, which its entries carry
  return home;
}

const key = (e) => encodeURIComponent(e.key);
const find = async (call, id, from = "2026-12-01", to = "2027-01-31") => (await call("GET", "/v1/entries", { from, to })).body.entries.find((e) => e.session?.endsWith(id));

// Alpha is chosen for Alderbrook, with its folder: the other sessions in its folder follow it.
async function chooseAlderbrook(call) {
  assert.equal((await call("PUT", "/v1/clients/Alderbrook", {}, {})).status, 200);
  const r = await call("PATCH", `/v1/entries/${key(await find(call, "alpha"))}`, {}, { client: "Alderbrook", folder: true });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.client, r.body.clientHow], ["Alderbrook", "you"]);
  return call;
}

const books = {
  async local() {
    recordWork();
    return chooseAlderbrook(api(localBook(), { now: () => new Date("2026-12-14T15:00:00Z") }));
  },
  async account(opts = {}) {
    // The server keeps the entries each computer synced; take them from a recorded computer.
    recordWork();
    const store = memoryStore();
    const email = "maya@example.com";
    const rec = records({ store, blobs: memoryBlobs(), mail: async () => {}, now: () => Date.parse("2026-12-14T15:00:00Z"), sign: () => "x", signBytes: () => "x", stamp: async () => null, bad: (m) => new Error(m) });
    const raw = await localBook().recorded("2026-12-01", "2027-01-31");
    assert.equal(raw.length, 4);
    assert.ok(raw.every((e) => /^[0-9a-f]{16}$/.test(e.place) && !JSON.stringify(e).includes("/work")), "entries carry a hash of the folder, never the folder");
    const h = createHash("sha256").update(email).digest("hex");
    for (const m of ["2026-12", "2027-01"]) await store.put(`entries#${h}#${m}`, Object.fromEntries(raw.filter((e) => e.date.startsWith(m)).map((e) => [e.key, e])));
    return chooseAlderbrook(api(rec.book(email), { now: () => new Date("2026-12-14T15:00:00Z"), ...opts }));
  },
};

for (const [where, open] of Object.entries(books)) {
  describe(`API on ${where === "local" ? "this computer" : "the account"}`, () => {
    test("settings: business details, tax registrations and default taxes; null clears; bad input is refused", async () => {
      const call = await open();
      const set = await call("PATCH", "/v1/settings", {}, { name: "Maya Lindqvist", address: "12 Rue Example\nMontréal QC", email: "maya@example.com", taxIds: [{ name: "GST/HST", number: "123456789 RT0001" }], currency: "CAD", paymentTermsDays: 30, taxes: [{ name: "GST", rate: 5 }, { name: "QST", rate: 9.975 }], notes: "Thank you." });
      assert.equal(set.status, 200, JSON.stringify(set.body));
      assert.equal(set.body.name, "Maya Lindqvist");
      assert.equal(set.body.paymentTermsDays, 30);
      assert.deepEqual(set.body.taxes.map((t) => t.rate), [5, 9.975]);
      const cleared = await call("PATCH", "/v1/settings", {}, { notes: null });
      assert.equal(cleared.body.notes, undefined);
      assert.equal((await call("GET", "/v1/settings")).body.address.legacy, "12 Rue Example\nMontréal QC", "no postal code: kept as typed");
      for (const bad of [{ colour: "red" }, { currency: "dollars" }, { taxes: [{ name: "GST", rate: 500 }] }, { taxIds: [{ name: "VAT" }] }, { paymentTermsDays: -1 }]) {
        const r = await call("PATCH", "/v1/settings", {}, bad);
        assert.equal(r.status, 400, JSON.stringify(bad));
        assert.ok(r.body.error);
      }
    });

    test("addresses: fields in and out, checked; text parsed into them, or kept as typed when it doesn't parse; refused with why", async () => {
      const call = await open();
      const ca = { street: "3 Example Dr", unit: "Suite 4", city: "Ottawa", region: "ON", postal: "K1J 6E3", country: "CA" };
      const r = await call("PATCH", "/v1/settings", {}, { address: { ...ca, region: "on", postal: "k1j6e3", country: undefined } });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.deepEqual(r.body.address, ca, "normalised; Canada by default");
      assert.deepEqual((await call("GET", "/v1/settings")).body.address, ca);
      // Text, as before: parsed the same way.
      const typed = await call("PUT", "/v1/clients/Northwind", {}, { address: "100 Sample Ave, Springfield, IL 62701, United States" });
      assert.deepEqual(typed.body.address, { street: "100 Sample Ave", city: "Springfield", region: "IL", postal: "62701", country: "US" });
      // Not clean: kept as typed, read back with what was found, and sent back as read it stays.
      const odd = "Alderbrook Market Ltd.\n400 King Street West\nToronto ON M5V 1K4";
      const kept = await call("PUT", "/v1/clients/Northwind", {}, { address: odd });
      assert.deepEqual(kept.body.address, { city: "Toronto", region: "ON", postal: "M5V 1K4", country: "CA", legacy: odd });
      assert.deepEqual((await call("PUT", "/v1/clients/Northwind", {}, { address: kept.body.address })).body.address, kept.body.address);
      for (const [bad, why] of [[{ street: "1 Main", city: "Austin", region: "TX", postal: "7330", country: "US" }, /ZIP/], [{ street: "1 Main", city: "Ottawa", region: "ON", postal: "12345" }, /postal code/], [{ city: "Ottawa" }, /street/], [{ street: "1 Main", city: "X", country: "Canada" }, /country/]]) {
        const no = await call("PUT", "/v1/clients/Northwind", {}, { address: bad });
        assert.equal(no.status, 400, JSON.stringify(bad));
        assert.match(no.body.error, why);
      }
      assert.deepEqual((await call("GET", "/v1/clients/Northwind")).body.address, kept.body.address, "a refused change changes nothing");
      assert.equal((await call("PUT", "/v1/clients/Northwind", {}, { address: null })).body.address, undefined, "null clears it");
    });

    test("clients: create, change some fields, list, delete", async () => {
      const call = await open();
      const c = await call("PUT", "/v1/clients/Northwind", {}, { rate: 120, email: "ap@northwind.example", taxId: "EU123", taxes: [], cycle: "month", sendDaysBefore: 3 });
      assert.equal(c.status, 200, JSON.stringify(c.body));
      assert.deepEqual([c.body.cycle, c.body.sendDaysBefore], ["month", 3]);
      const changed = await call("PUT", "/v1/clients/Northwind", {}, { rate: 130 });
      assert.equal(changed.body.rate, 130);
      assert.equal(changed.body.email, "ap@northwind.example");
      assert.deepEqual((await call("GET", "/v1/clients")).body.clients.map((x) => x.name).sort(), ["Alderbrook", "Northwind"]);
      assert.equal((await call("PUT", "/v1/clients/a%2Fb", {}, {})).status, 400);
      for (const bad of [{ cycle: "daily" }, { sendDaysBefore: 15 }, { sendDaysBefore: -1 }, { sendDaysBefore: 1.5 }, { schedule: { invoice: "month" } }]) assert.equal((await call("PUT", "/v1/clients/X", {}, bad)).status, 400, JSON.stringify(bad));
      const more = await call("PUT", "/v1/clients/Northwind", {}, { contact: "Claire Dubé", paymentTermsDays: 45, notes: "PO 4471", locale: "fr-CA" });
      assert.equal(more.status, 200, JSON.stringify(more.body));
      assert.deepEqual([more.body.contact, more.body.paymentTermsDays, more.body.notes, more.body.locale], ["Claire Dubé", 45, "PO 4471", "fr-CA"]);
      assert.equal((await call("GET", "/v1/clients/Northwind")).body.paymentTermsDays, 45);
      for (const bad of [{ email: "not an email" }, { email: "ap@northwind" }, { locale: "french" }, { locale: "xx-YY" }, { paymentTermsDays: 400 }, { contact: 5 }]) {
        const r = await call("PUT", "/v1/clients/Northwind", {}, bad);
        assert.equal(r.status, 400, JSON.stringify(bad));
        assert.ok(r.body.error);
      }
      const cleared = await call("PUT", "/v1/clients/Northwind", {}, { locale: null, paymentTermsDays: null, sendDaysBefore: null });
      assert.deepEqual([cleared.body.locale, cleared.body.paymentTermsDays, cleared.body.sendDaysBefore], [undefined, undefined, undefined]);
      assert.equal((await call("DELETE", "/v1/clients/Northwind")).status, 200);
      assert.equal((await call("GET", "/v1/clients/Northwind")).status, 404);
    });

    test("entries: recorded work with your changes beside it; hand-added work; recorded work is never deleted", async () => {
      const call = await open();
      const list = async () => (await call("GET", "/v1/entries", { from: "2026-12-01", to: "2026-12-31", client: "Alderbrook" })).body.entries;
      const recorded = await list();
      assert.deepEqual(recorded.map((e) => [e.date, e.kind, e.hours]), [["2026-12-08", "recorded", 0.75], ["2026-12-09", "recorded", 1.5]]);
      assert.ok(recorded.every((e) => e.client === "Alderbrook" && e.billable && e.recorded > 0 && !e.edited.length));
      const [a, b] = recorded;

      const edited = await call("PATCH", `/v1/entries/${encodeURIComponent(a.key)}`, {}, { hours: 1, description: "Fixed the cart total" });
      assert.equal(edited.status, 200, JSON.stringify(edited.body));
      assert.equal(edited.body.hours, 1);
      assert.equal(edited.body.recorded, a.recorded, "recorded time stays beside the change");
      assert.deepEqual(edited.body.edited, ["description", "hours"]);
      const reset = await call("PATCH", `/v1/entries/${encodeURIComponent(a.key)}`, {}, { hours: null });
      assert.equal(reset.body.hours, 0.75);
      assert.equal(reset.body.description, "Fixed the cart total");

      assert.equal((await call("PATCH", `/v1/entries/${encodeURIComponent(b.key)}`, {}, { billable: false })).body.billable, false);
      const gone = await call("DELETE", `/v1/entries/${encodeURIComponent(b.key)}`);
      assert.equal(gone.status, 409);
      assert.match(gone.body.error, /billable: false/);
      assert.equal((await list()).length, 2, "recorded work stays");

      const added = await call("POST", "/v1/entries", {}, { client: "Alderbrook", date: "2026-12-10", hours: 0.5, description: "Call about the launch" });
      assert.equal(added.status, 200, JSON.stringify(added.body));
      assert.equal(added.body.kind, "manual");
      assert.equal(added.body.recorded, null);
      const moved = await call("PATCH", `/v1/entries/${added.body.key}`, {}, { date: "2026-12-11", hours: 0.75 });
      assert.deepEqual([moved.body.date, moved.body.hours], ["2026-12-11", 0.75]);
      assert.deepEqual((await list()).map((e) => e.kind), ["recorded", "recorded", "manual"]);
      assert.equal((await call("DELETE", `/v1/entries/${added.body.key}`)).status, 200);
      assert.equal((await list()).length, 2);

      for (const [method, path, body] of [["POST", "/v1/entries", { client: "Nobody", date: "2026-12-10", hours: 1 }], ["POST", "/v1/entries", { client: "Alderbrook", date: "12/10/2026", hours: 1 }], ["POST", "/v1/entries", { client: "Alderbrook", date: "2026-12-10", hours: 30 }], ["PATCH", `/v1/entries/${encodeURIComponent(a.key)}`, { hours: "two" }], ["PATCH", "/v1/entries/nope%7C2026-12-08", { hours: 1 }]]) {
        assert.ok([400, 404].includes((await call(method, path, {}, body)).status), `${method} ${JSON.stringify(body)}`);
      }
      assert.equal((await call("GET", "/v1/entries", { from: "2026-12-01" })).status, 400);
    });

    test("documents: choose a range, leave entries out, get totals with taxes, then the files", async () => {
      const call = await open();
      await call("PATCH", "/v1/settings", {}, { name: "Maya Lindqvist", taxIds: [{ name: "GST/HST", number: "123456789 RT0001" }], taxes: [{ name: "GST", rate: 5 }, { name: "QST", rate: 9.975 }] });
      await call("PUT", "/v1/clients/Alderbrook", {}, { rate: 100, address: "1 Main St\nToronto ON", taxId: "987654321", paymentTermsDays: 45, locale: "fr-CA" });
      const [a, b] = (await call("GET", "/v1/entries", { from: "2026-12-01", to: "2026-12-31", client: "Alderbrook" })).body.entries;
      const extra = (await call("POST", "/v1/entries", {}, { client: "Alderbrook", date: "2026-12-10", hours: 0.5, description: "Call about the launch" })).body;

      const all = await call("POST", "/v1/documents", {}, { client: "Alderbrook", from: "2026-12-07", to: "2026-12-13", preview: true });
      assert.equal(all.status, 200, JSON.stringify(all.body));
      assert.equal(all.body.hours, 2.75);
      assert.equal(all.body.subtotal, 275);
      assert.deepEqual(all.body.taxes.map((t) => t.amount), [13.75, 27.43]);
      assert.equal(all.body.total, 316.18);
      // The invoice's file, in the client's language (the app shows it: tests/blackbox/paid.test.mjs).
      const pdf = await call("POST", "/v1/documents", {}, { client: "Alderbrook", from: "2026-12-07", to: "2026-12-13", make: ["invoice"], preview: "files" });
      const text = pdfText(Buffer.from(pdf.body.files[0].data, "base64"));
      for (const s of ["Maya Lindqvist", "1 Main St", "Toronto ON", "Numéro de taxe : 987654321", "GST/HST : 123456789 RT0001", "Sous-total 275,00 $", "GST (5 %) 13,75 $", "QST (9,975 %) 27,43 $", "316,18 $"]) assert.ok(text.includes(flat(s)), `${s} is on the PDF\n${text}`);

      const fewer = await call("POST", "/v1/documents", {}, { client: "Alderbrook", from: "2026-12-07", to: "2026-12-13", exclude: [b.key], preview: true });
      assert.equal(fewer.body.hours, 1.25);
      assert.equal(fewer.body.lines.length, 2);
      assert.equal((await call("GET", "/v1/documents")).body.documents.length, 0, "a preview saves nothing");

      await call("PATCH", `/v1/entries/${encodeURIComponent(a.key)}`, {}, { billable: false });
      const made = await call("POST", "/v1/documents", {}, { client: "Alderbrook", from: "2026-12-07", to: "2026-12-13" });
      assert.equal(made.status, 200, JSON.stringify(made.body));
      const names = made.body.files.map((f) => f.name);
      assert.ok(names.some((n) => n.endsWith(".xlsx")) && !names.some((n) => n.startsWith("report-")) && names.some((n) => /^invoice-.*\.pdf$/.test(n)), names.join());
      const inv = JSON.parse(Buffer.from(made.body.files.find((f) => f.name.endsWith(".json")).data, "base64"));
      assert.deepEqual(inv.lines.map((l) => [l.date, l.hours, !!l.manual]), [["2026-12-09", 1.5, false], ["2026-12-10", 0.5, true]], "not billable: left off the invoice");
      assert.equal(inv.subtotal, 200);
      assert.equal(inv.total, 229.95);
      assert.equal(inv.to.taxId, "987654321");
      assert.equal(inv.due, "2027-01-28", "the client's own payment terms");
      assert.equal(inv.locale, "fr-CA");
      assert.match(inv.period, /^Travaux du 7 décembre 2026 au 13 décembre 2026$/);
      assert.equal(inv.from.taxIds[0].number, "123456789 RT0001");
      assert.equal(made.body.document.number, inv.number);
      assert.ok(made.body.files.find((f) => f.name.endsWith(".pdf")).data.length > 1000);

      const again = await call("POST", "/v1/documents", {}, { client: "Alderbrook", from: "2026-12-07", to: "2026-12-13", make: ["invoice"] });
      assert.equal(again.body.document.number, inv.number, "the same range keeps its invoice number");
      const other = await call("POST", "/v1/documents", {}, { client: "Alderbrook", from: "2026-12-07", to: "2026-12-10", make: ["invoice"] });
      assert.equal(other.status, 409, "its work is on the first invoice already");
      assert.equal((await call("GET", "/v1/documents")).body.documents.length, 2);

      assert.equal((await call("POST", "/v1/documents", {}, { client: "Alderbrook", from: "2026-12-20", to: "2026-12-07" })).status, 400);
      assert.equal((await call("POST", "/v1/documents", {}, { client: "Alderbrook", from: "2026-11-01", to: "2026-11-30" })).status, 409);
      assert.equal((await call("POST", "/v1/documents", {}, { client: "Alderbrook", from: "2026-12-07", to: "2026-12-13", make: ["poster"] })).status, 400);
      void extra;
    });

    // Today is Dec 14 (a fixed clock, local days): a range ending later isn't over yet. It isn't
    // refused; the answer says so, so the agent can tell the user. Not kept with the document.
    test("a range that ends after today: endsAfterToday in the preview and the make answer, never stored", async () => {
      const call = await open();
      await call("PATCH", "/v1/settings", {}, { name: "Maya Lindqvist" });
      await call("PUT", "/v1/clients/Alderbrook", {}, { rate: 100 });
      const ask = (to, extra = {}) => call("POST", "/v1/documents", {}, { client: "Alderbrook", from: "2026-12-01", to, ...extra });
      assert.equal((await ask("2026-12-31", { preview: true })).body.endsAfterToday, true);
      assert.equal((await ask("2026-12-15", { preview: true })).body.endsAfterToday, true, "tomorrow");
      assert.equal("endsAfterToday" in (await ask("2026-12-14", { preview: true })).body, false, "today: over by tonight, not flagged");
      assert.equal("endsAfterToday" in (await ask("2026-12-13", { preview: true })).body, false);
      assert.equal((await ask("2026-12-31", { preview: "files", make: ["invoice"] })).body.endsAfterToday, true);
      const made = await ask("2026-12-31");
      assert.equal(made.status, 200, JSON.stringify(made.body));
      assert.equal(made.body.endsAfterToday, true);
      assert.equal("endsAfterToday" in made.body.document, false);
      assert.equal((await call("GET", "/v1/documents")).body.documents.some((d) => "endsAfterToday" in d), false, "not kept");
      // The agent's tools say it too.
      const run = async (method, path, query, body) => { const r = await call(method, path, query, body); if (r.status !== 200) throw new Error(r.body.error); return r.body; };
      for (const [name, args] of [["preview_documents", {}], ["make_documents", {}]]) {
        const req = new Request("http://x/mcp", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: { client: "Alderbrook", from: "2026-12-01", to: "2026-12-31", ...args } } }) });
        const { result } = await (await mcpResponse(req, run)).json();
        assert.equal(JSON.parse(result.content[0].text).endsAfterToday, true, name);
      }
    });

    test("invoiced work: marked on its entries, left out of other invoices, kept by the same invoice made again, and locked", async () => {
      const call = await open();
      await call("PATCH", "/v1/settings", {}, { name: "Maya Lindqvist" });
      await call("PUT", "/v1/clients/Alderbrook", {}, { rate: 100 });
      const first = await call("POST", "/v1/documents", {}, { client: "Alderbrook", from: "2026-12-07", to: "2026-12-08" });
      assert.equal(first.status, 200, JSON.stringify(first.body));
      assert.equal(first.body.alreadyInvoiced, 0);
      const n1 = first.body.document.number;
      const alpha = await find(call, "alpha"), beta = await find(call, "beta");
      assert.deepEqual(alpha.invoice, { id: first.body.document.id, number: n1 });
      assert.equal(beta.invoice, null);

      // A new invoice for the week: alpha is on n1 already, so it and its timesheet leave it out.
      const week = { client: "Alderbrook", from: "2026-12-07", to: "2026-12-13" };
      const preview = await call("POST", "/v1/documents", {}, { ...week, preview: true });
      assert.equal(preview.body.alreadyInvoiced, 1);
      assert.equal(preview.body.hours, 1.5);
      assert.deepEqual(preview.body.lines.map((l) => l.key), [beta.key]);
      const second = await call("POST", "/v1/documents", {}, week);
      assert.equal(second.status, 200, JSON.stringify(second.body));
      assert.equal(second.body.alreadyInvoiced, 1);
      assert.notEqual(second.body.document.number, n1);
      assert.deepEqual(second.body.document.entries, [beta.key]);
      assert.equal(second.body.document.alreadyInvoiced, undefined, "the count isn't stored");
      const inv = JSON.parse(Buffer.from(second.body.files.find((f) => f.name.endsWith(".json")).data, "base64"));
      assert.deepEqual(inv.lines.map((l) => l.date), ["2026-12-09"]);
      assert.equal(inv.subtotal, 150);
      // Made again (a corrected n1): it keeps its own work.
      const again = await call("POST", "/v1/documents", {}, { client: "Alderbrook", from: "2026-12-07", to: "2026-12-08" });
      assert.equal(again.body.document.number, n1);
      assert.equal(again.body.alreadyInvoiced, 0);
      assert.deepEqual(again.body.document.entries, [alpha.key]);
      // Nothing left for a third invoice over the same days.
      const none = await call("POST", "/v1/documents", {}, { client: "Alderbrook", from: "2026-12-08", to: "2026-12-09", make: ["invoice"] });
      assert.equal(none.status, 409);

      // Invoiced work is locked: one plain sentence, nothing changed.
      for (const body of [{ hours: 2 }, { hours: null }, { description: "Other" }, { billable: false }, { client: false }, { client: null }]) {
        const r = await call("PATCH", `/v1/entries/${key(alpha)}`, {}, body);
        assert.equal(r.status, 409, JSON.stringify(body));
        assert.equal(r.body.error, `This work is on invoice ${n1}.`);
      }
      assert.deepEqual(await find(call, "alpha"), { ...alpha, invoice: { id: again.body.document.id, number: n1 } }, "unchanged; the latest n1 is the one it is on");
      const manual = (await call("POST", "/v1/entries", {}, { client: "Alderbrook", date: "2026-12-11", hours: 1, description: "Call" })).body;
      const third = await call("POST", "/v1/documents", {}, { client: "Alderbrook", from: "2026-12-11", to: "2026-12-11", make: ["invoice"] });
      assert.equal(third.status, 200, JSON.stringify(third.body));
      for (const [m, body] of [["PATCH", { hours: 3 }], ["PATCH", { date: "2026-12-12" }], ["DELETE", {}]]) {
        const r = await call(m, `/v1/entries/${manual.key}`, {}, body);
        assert.equal(r.status, 409, m);
        assert.equal(r.body.error, `This work is on invoice ${third.body.document.number}.`);
      }
      // Work on no invoice still changes.
      assert.equal((await call("PATCH", `/v1/entries/${key(await find(call, "delta"))}`, {}, { hours: 1 })).status, 200);
    });

    test("invoiced work keeps its invoice's client: a computer's answer or a folder rule doesn't move it", async () => {
      const call = await open();
      await call("PATCH", "/v1/settings", {}, { name: "Maya Lindqvist" });
      await call("PUT", "/v1/clients/Alderbrook", {}, { rate: 100 });
      await call("PUT", "/v1/clients/Northwind", {}, { rate: 100 });
      const device = (await find(call, "gamma")).device;
      assert.equal((await call("PUT", `/v1/computers/${device}`, {}, { client: "Alderbrook" })).status, 200);
      assert.deepEqual([(await find(call, "beta")).clientHow, (await find(call, "gamma")).clientHow], ["auto", "computer"]);
      const inv = await call("POST", "/v1/documents", {}, { client: "Alderbrook", from: "2026-12-09", to: "2026-12-09", make: ["invoice"] });
      assert.equal(inv.status, 200, JSON.stringify(inv.body));
      assert.equal(inv.body.document.entries.length, 2);
      // The folder's rule (made through delta, on no invoice) and the computer's answer both go to Northwind.
      assert.equal((await call("PATCH", `/v1/entries/${key(await find(call, "delta"))}`, {}, { client: "Northwind", folder: true })).status, 200);
      assert.equal((await call("PUT", `/v1/computers/${device}`, {}, { client: "Northwind" })).status, 200);
      for (const id of ["beta", "gamma"]) assert.deepEqual(((e) => [e.client, e.invoice?.number])(await find(call, id)), ["Alderbrook", inv.body.document.number], id);
      assert.equal((await find(call, "delta")).client, "Northwind", "work on no invoice follows the rule");
      assert.equal((await call("POST", "/v1/documents", {}, { client: "Northwind", from: "2026-12-09", to: "2026-12-09", preview: true })).body.hours, 0);
      const again = await call("POST", "/v1/documents", {}, { client: "Alderbrook", from: "2026-12-09", to: "2026-12-09", make: ["invoice"] });
      assert.deepEqual([again.body.document.number, again.body.document.entries.length], [inv.body.document.number, 2], "made again, it still holds both");
    });

    test("entries by status: billable (not yet invoiced), invoiced, not billable", async () => {
      const call = await open();
      await call("PATCH", "/v1/settings", {}, { name: "Maya Lindqvist" });
      await call("PUT", "/v1/clients/Alderbrook", {}, { rate: 100 });
      assert.equal((await call("POST", "/v1/documents", {}, { client: "Alderbrook", from: "2026-12-07", to: "2026-12-08" })).status, 200);
      await call("PATCH", `/v1/entries/${key(await find(call, "delta"))}`, {}, { billable: false });
      const ids = async (status) => (await call("GET", "/v1/entries", { from: "2026-12-01", to: "2027-01-31", client: "Alderbrook", status })).body.entries.map((e) => e.session?.split("-").pop());
      assert.deepEqual(await ids("invoiced"), ["alpha"]);
      assert.deepEqual(await ids("billable"), ["beta"]);
      assert.deepEqual(await ids("not-billable"), ["delta"]);
      assert.deepEqual(await ids(undefined), ["alpha", "beta", "delta"]);
      assert.equal((await call("GET", "/v1/entries", { from: "2026-12-01", to: "2027-01-31", status: "paid" })).status, 400);
    });

    test("who it is for: the session's choice, else its folder's rule, else its computer's answer, else unassigned", async () => {
      const call = await open();
      const who = async (id) => { const e = await find(call, id); return [e.client, e.clientHow]; };
      assert.deepEqual(await who("beta"), ["Alderbrook", "auto"], "the folder's rule");
      assert.deepEqual(await who("delta"), ["Alderbrook", "auto"]);
      assert.deepEqual(await who("gamma"), [null, null], "no rule, no answer: unassigned");
      const none = (await call("GET", "/v1/entries", { from: "2026-12-01", to: "2027-01-31", client: "none" })).body.entries;
      assert.deepEqual(none.map((e) => e.session?.split("-").pop()), ["gamma"]);

      // A choice for one session makes no rule: the rest of the folder keeps its rule.
      await call("PUT", "/v1/clients/Northwind", {}, {});
      const beta = await call("PATCH", `/v1/entries/${key(await find(call, "beta"))}`, {}, { client: "Northwind" });
      assert.deepEqual([beta.body.client, beta.body.clientHow], ["Northwind", "you"]);
      assert.deepEqual(await who("delta"), ["Alderbrook", "auto"]);
      assert.equal((await call("PATCH", `/v1/entries/${key(await find(call, "beta"))}`, {}, { client: null })).status, 200);
      assert.deepEqual(await who("beta"), ["Alderbrook", "auto"]);

      // The computer's answer covers what has no choice or rule.
      const id = (await find(call, "gamma")).device;
      assert.ok(id, "entries name the computer that recorded them");
      const set = await call("PUT", `/v1/computers/${id}`, {}, { client: "Northwind" });
      assert.deepEqual(set.body, { id, client: "Northwind" });
      assert.deepEqual(await who("gamma"), ["Northwind", "computer"]);
      assert.deepEqual(await who("delta"), ["Alderbrook", "auto"], "the folder's rule wins");
      assert.deepEqual((await call("GET", "/v1/computers")).body.computers, [{ id, client: "Northwind" }]);
      await call("PUT", `/v1/computers/${id}`, {}, { client: "several" });
      assert.deepEqual(await who("gamma"), [null, null], "several: each session is asked");
      await call("PUT", `/v1/computers/${id}`, {}, { client: false });
      assert.deepEqual(await who("gamma"), [false, "computer"]);
      assert.equal((await call("PUT", `/v1/computers/${id}`, {}, { client: "Nobody" })).status, 404);
      assert.equal((await call("PUT", "/v1/computers/x", {}, { client: false })).status, 400);
      assert.equal((await call("PUT", `/v1/computers/${id}`, {}, {})).status, 400);
      await call("PUT", `/v1/computers/${id}`, {}, { client: null });
      assert.deepEqual(await who("gamma"), [null, null]);

      // Not client work, remembered as a choice.
      const g = await call("PATCH", `/v1/entries/${key(await find(call, "gamma"))}`, {}, { client: false });
      assert.deepEqual([g.body.client, g.body.clientHow], [false, "you"]);
      assert.deepEqual(await who("gamma"), [false, "you"]);
      assert.equal((await call("PATCH", `/v1/entries/${key(await find(call, "gamma"))}`, {}, { client: "Nobody" })).status, 404);
      assert.equal((await call("PATCH", `/v1/entries/${key(await find(call, "gamma"))}`, {}, { client: 7 })).status, 400);
      assert.equal((await call("PATCH", `/v1/entries/${key(await find(call, "gamma"))}`, {}, { folder: true })).status, 400);

      // A new rule for the folder decides it; the sessions' own choices stay.
      await call("PATCH", `/v1/entries/${key(await find(call, "delta", "2027-01-01"))}`, {}, { client: "Northwind", folder: true });
      assert.deepEqual(await who("beta"), ["Northwind", "auto"]);
      assert.deepEqual(await who("alpha"), ["Alderbrook", "you"]);
    });

    test("reassigning a session moves all its work, and documents follow", async () => {
      const call = await open();
      await call("PUT", "/v1/clients/Alderbrook", {}, { rate: 100 });
      await call("PUT", "/v1/clients/Northwind", {}, { rate: 100 });
      const hours = async (client) => (await call("POST", "/v1/documents", {}, { client, from: "2026-12-07", to: "2026-12-13", preview: true })).body.hours;
      assert.equal(await hours("Alderbrook"), 2.25);
      assert.equal(await hours("Northwind"), 0);
      await call("PATCH", `/v1/entries/${key(await find(call, "beta"))}`, {}, { client: "Northwind" });
      assert.equal(await hours("Alderbrook"), 0.75);
      assert.equal(await hours("Northwind"), 1.5);
      const made = await call("POST", "/v1/documents", {}, { client: "Northwind", from: "2026-12-07", to: "2026-12-13", make: ["timesheet"] });
      assert.equal(made.status, 200, JSON.stringify(made.body));
      assert.equal(made.body.document.entries.length, 1);
    });
  });
}

describe("sending documents by email", () => {
  const range = { client: "Alderbrook", from: "2026-12-07", to: "2026-12-13" };
  const now = () => new Date("2026-12-14T15:00:00Z");

  test("this computer has no mail service: sending is refused with what to do, and nothing is made", async () => {
    recordWork();
    const call = await chooseAlderbrook(api(localBook(), { now }));
    await call("PATCH", "/v1/settings", {}, { name: "Maya Lindqvist" });
    const r = await call("POST", "/v1/documents", {}, { ...range, send: "me" });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /^Sending email needs Workstub's server/);
    assert.equal((await call("GET", "/v1/documents")).body.documents.length, 0);
  });

  test("on the account: documents go to you only, never to the client; what was sent is in the list of documents", async () => {
    recordWork();
    const store = memoryStore(), email = "maya@example.com", mails = [];
    const mail = async (to, subject, text, attachments = [], opts = {}) => { mails.push({ to, subject, text, attachments: attachments.map((a) => a.name), ...opts }); };
    const rec = records({ store, blobs: memoryBlobs(), mail, now: () => now().getTime(), sign: () => "x", signBytes: () => "x", stamp: async () => null, bad: (m) => new Error(m) });
    const raw = await localBook().recorded("2026-12-01", "2026-12-31");
    await store.put(`entries#${createHash("sha256").update(email).digest("hex")}#2026-12`, Object.fromEntries(raw.map((e) => [e.key, e])));
    const call = await chooseAlderbrook(api(rec.book(email), { now, send: (m) => rec.sendDocuments(email, m) }));
    await call("PATCH", "/v1/settings", {}, { name: "Maya Lindqvist" });
    await call("PUT", "/v1/clients/Alderbrook", {}, { rate: 100, email: "billing@alder.example" });

    for (const bad of [{ send: "client" }, { send: "everyone" }, { send: "me", preview: true }]) assert.equal((await call("POST", "/v1/documents", {}, { ...range, ...bad })).status, 400, JSON.stringify(bad));
    for (const old of [{ cc: ["ops@alder.example"] }, { sendToClient: true }]) {
      const r = await call("PUT", "/v1/clients/Alderbrook", {}, old);
      assert.equal(r.status, 400, JSON.stringify(old));
      assert.match(r.body.error, /unknown field/);
    }
    assert.equal(mails.length, 0);

    const me = await call("POST", "/v1/documents", {}, { ...range, send: "me" });
    assert.equal(me.status, 200, JSON.stringify(me.body));
    assert.equal(mails.length, 1);
    assert.equal(mails[0].to, email);
    assert.equal(mails[0].cc, undefined);
    assert.equal(mails[0].replyTo, undefined);
    assert.match(mails[0].subject, /Alderbrook/);
    assert.ok(mails[0].attachments.length === 2 && !mails[0].attachments.some((n) => n.endsWith(".json")), mails[0].attachments.join());
    assert.deepEqual(me.body.document.sent, { to: email, at: now().toISOString() });
    assert.deepEqual((await call("GET", "/v1/documents")).body.documents.map((d) => d.sent?.to), [email]);
  });

  test("old stored client fields (cc, sendToClient, approvals) are kept but never shown or used", async () => {
    recordWork();
    const store = memoryStore(), email = "maya@example.com";
    const rec = records({ store, blobs: memoryBlobs(), mail: async () => {}, now: () => now().getTime(), sign: () => "x", signBytes: () => "x", stamp: async () => null, bad: (m) => new Error(m) });
    await store.put(`acct#${createHash("sha256").update(email).digest("hex")}`, { email, devices: {}, ledger: {}, documents: [{ id: "d1", made: "2026-12-01T00:00:00Z", client: "Alderbrook", from: "2026-11-01", to: "2026-11-30", files: ["x.pdf"], sent: { to: "billing@alder.example", cc: [email], at: "2026-12-01T00:00:00Z" }, approved: { at: "2026-12-02T00:00:00Z", by: "Claire", receipt: "r" } }],
      config: { clients: { Alderbrook: { rate: 100, email: "billing@alder.example", cc: ["ops@alder.example"], sendToClient: true } }, profile: {}, adjustments: {}, manual: {}, assignments: {}, updated: "2026-11-01T00:00:00Z" } });
    const call = api(rec.book(email), { now });
    const c = (await call("GET", "/v1/clients/Alderbrook")).body;
    assert.equal(c.cc, undefined);
    assert.equal(c.sendToClient, undefined);
    assert.equal(c.email, "billing@alder.example", "the client's own email stays: it is printed on the invoice");
    const [d] = (await call("GET", "/v1/documents")).body.documents;
    assert.equal(d.approved, undefined);
  });
});

test("chats are kept only on the account: this computer's API says so", async () => {
  recordWork();
  const call = api(localBook());
  for (const [m, p] of [["GET", "/v1/chats"], ["DELETE", "/v1/chats"], ["DELETE", "/v1/chats/claude-code-alpha"]]) {
    const r = await call(m, p);
    assert.equal(r.status, 404);
    assert.match(r.body.error, /only on the account/);
  }
});

// A Professional account as the server runs it (server/app.mjs): documents proven and sealed with
// Workstub's key; pro says whether the account has the plan (previews only; making is gated).
const keys = generateKeyPairSync("ed25519");
const PUB = keys.publicKey.export({ format: "jwk" }).x;
const sealer = (data) => seal(data, (m) => sign(null, m, keys.privateKey).toString("base64url"));
const proAccount = (pro = true) => books.account({ proof: true, seal: sealer, pro: async () => pro });
const DEC = { client: "Alderbrook", from: "2026-12-07", to: "2026-12-13" };
const fileOf = (body, re) => Buffer.from(body.files.find((f) => re.test(f.name)).data, "base64");
const lines = (buf) => execFileSync("pdftotext", ["-layout", "-", "-"], { input: buf }).toString().split("\n").map((l) => l.trimEnd());
const footer = (buf) => lines(buf).find((l) => l.includes("workstub.dev/verify")) ?? "";
// Spacing collapsed: pdftotext lays columns out by the widest line, which the footer can be.
const unfooted = (buf) => lines(buf).filter((l) => !l.includes("workstub.dev/verify")).map((l) => l.replace(/\s+/g, " ").trim());

describe("the preview is the PDF", () => {
  test("Professional: the invoice preview is the invoice Make produces, line for line: its number, dates, footer; no PREVIEW mark, no proof", async () => {
    const call = await proAccount();
    await call("PATCH", "/v1/settings", {}, { name: "Maya Lindqvist", email: "maya@example.com", address: "3 Example Dr, Ottawa, ON K1A 0A1" });
    await call("PUT", "/v1/clients/Alderbrook", {}, { rate: 100 });
    const preview = await call("POST", "/v1/documents", {}, { ...DEC, make: ["invoice"], preview: "files" });
    assert.equal(preview.status, 200, JSON.stringify(preview.body));
    const shown = fileOf(preview.body, /\.pdf$/);
    assert.equal((await checkSeal(shown, PUB)).status, "none", "no proof in a preview");
    const made = await call("POST", "/v1/documents", {}, { ...DEC, make: ["invoice"] });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    const real = fileOf(made.body, /\.pdf$/);
    assert.equal((await checkSeal(real, PUB)).status, "valid");
    // Line for line, but for the footer: only the made invoice is signed, and says so.
    assert.deepEqual(unfooted(shown), unfooted(real), "the same text, line for line");
    assert.match(footer(real), /Digitally signed and timestamped · Verify at workstub\.dev\/verify · Backed by/);
    assert.match(footer(shown), /^\s*Verify at workstub\.dev\/verify · Backed by/, "the preview: where to verify, no claim");
    assert.ok(lines(shown).some((l) => l.includes(`INVOICE NO.`) && l.includes(made.body.document.number)), "the number it gets");
    assert.ok(!lines(shown).join("\n").includes("PREVIEW"));
    assert.ok(lines(shown).join("\n").includes("Verify at workstub.dev/verify"));
  });

  test("Professional: summary-only invoices, per hour and then a fixed fee (the description kept): the preview's text is Make's", async () => {
    const call = await proAccount();
    await call("PATCH", "/v1/settings", {}, { name: "Maya Lindqvist" });
    for (const [c, line] of [[{ rate: 100, invoiceDescription: "Backend engineering" }, /Backend engineering\s+\d+\.\d\d\s+\$100\.00/], [{ rate: null, feePerYear: 120000 }, /Backend engineering\s+7\/31\s+\$10,000\.00/]]) {
      await call("PUT", "/v1/clients/Alderbrook", {}, c);
      const shown = fileOf((await call("POST", "/v1/documents", {}, { ...DEC, make: ["invoice"], preview: "files" })).body, /\.pdf$/);
      const made = await call("POST", "/v1/documents", {}, { ...DEC, make: ["invoice"] });
      assert.equal(made.status, 200, JSON.stringify(made.body));
      assert.deepEqual(unfooted(shown), unfooted(fileOf(made.body, /\.pdf$/)), "the same text, line for line, but the signed footer");
      assert.match(lines(shown).join("\n"), line);
    }
  });

  test("the number: the next one, read only; previewing twice doesn't advance the counter; a remake's preview shows its own", async () => {
    const call = await proAccount();
    await call("PATCH", "/v1/settings", {}, { name: "Maya Lindqvist" });
    await call("PUT", "/v1/clients/Alderbrook", {}, { rate: 100 });
    const numberIn = async (body) => /INVOICE NO\.\s+(\S+)/.exec(lines(fileOf((await call("POST", "/v1/documents", {}, { ...body, make: ["invoice"], preview: "files" })).body, /\.pdf$/)).join("\n"))?.[1];
    const first = await numberIn(DEC);
    assert.equal(await numberIn(DEC), first, "the same number twice");
    const made = await call("POST", "/v1/documents", {}, { ...DEC, make: ["invoice"] });
    assert.equal(made.body.document.number, first, "preview, then Make: the same number");
    assert.equal(await numberIn(DEC), first, "made again: its own number");
    assert.match(first, /^\d{4}-0001$/);
    assert.equal(await numberIn({ client: "Alderbrook", from: "2027-01-01", to: "2027-01-31" }), first.replace(/0001$/, "0002"), "other dates: the next number");
  });

  test("a free account's preview: marked PREVIEW, with the number it would get, no proof and no footer line", async () => {
    const call = await proAccount(false);
    await call("PATCH", "/v1/settings", {}, { name: "Maya Lindqvist" });
    await call("PUT", "/v1/clients/Alderbrook", {}, { rate: 100 });
    const r = await call("POST", "/v1/documents", {}, { ...DEC, make: ["invoice"], preview: "files" });
    const text = lines(fileOf(r.body, /\.pdf$/)).join("\n");
    assert.match(text, /Preview — not a valid invoice/);
    assert.match(text, /INVOICE NO\.\s+\d{4}-\d{4}/);
    assert.ok(!text.includes("workstub.dev/verify"));
    assert.equal((await checkSeal(fileOf(r.body, /\.pdf$/), PUB)).status, "none");
  });

  test("preview: true answers the lines and totals, and no longer the invoice's words (the app shows the PDF)", async () => {
    const call = await proAccount();
    await call("PUT", "/v1/clients/Alderbrook", {}, { rate: 100 });
    const r = await call("POST", "/v1/documents", {}, { ...DEC, preview: true });
    assert.equal(r.status, 200);
    assert.ok(r.body.lines.length && r.body.total != null);
    assert.equal("invoice" in r.body, false);
  });
});

// Reissue: an invoice made again with the current settings and client details, the same number and
// the same entries, as a new document that says which one it reissues. Proven like any document.
// Never emailed.
describe("reissue an invoice", () => {
  test("the same number and entries, today's details; listed as reissued; its proof checks; nothing emailed", async () => {
    let mailed = 0;
    const call = await proAccount();
    await call("PATCH", "/v1/settings", {}, { name: "Maya Lindqvist", address: "1 Old Rd, Ottawa, ON K1A 0A1" });
    await call("PUT", "/v1/clients/Alderbrook", {}, { rate: 100 });
    const made = await call("POST", "/v1/documents", {}, { ...DEC, make: ["invoice"] });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    const { id, number, entries } = made.body.document;
    // Some info was wrong: the address and the client's details change, and more work lands in its dates.
    await call("PATCH", "/v1/settings", {}, { address: "3 Example Dr, Ottawa, ON K1A 0A1" });
    await call("PUT", "/v1/clients/Alderbrook", {}, { contact: "Pat Example" });
    await call("POST", "/v1/entries", {}, { client: "Alderbrook", date: "2026-12-10", hours: 2, description: "Added later" });

    const again = await call("POST", `/v1/documents/${id}/reissue`);
    assert.equal(again.status, 200, JSON.stringify(again.body));
    const d = again.body.document;
    assert.deepEqual([d.number, d.entries, d.reissues, d.client, d.from, d.to], [number, entries, id, "Alderbrook", DEC.from, DEC.to], "the same invoice");
    assert.equal(d.sent, undefined, "not emailed");
    assert.deepEqual(again.body.files.map((f) => f.name), [`invoice-${number}.pdf`, `invoice-${number}.json`], "the invoice only");
    const pdf = fileOf(again.body, /\.pdf$/);
    const text = lines(pdf).join("\n");
    assert.ok(text.includes("3 Example Dr") && !text.includes("1 Old Rd") && text.includes("Attn: Pat Example"), "today's details");
    assert.ok(!text.includes("Added later"), "the same entries: work added since isn't on it");
    const proof = await checkSeal(pdf, PUB);
    assert.equal(proof.status, "valid", "its proof checks at /verify");
    assert.equal(proof.proof.number, number);
    // The history: the reissue, newest first, says which it reissues and when.
    const [top] = (await call("GET", "/v1/documents")).body.documents;
    assert.deepEqual([top.id, top.reissues, top.number, top.made.slice(0, 10)], [d.id, id, number, "2026-12-14"]);
    // The work added since is still free for the next invoice, and the invoiced work stays on it.
    const free = (await call("GET", "/v1/entries", { from: "2026-12-10", to: "2026-12-10", client: "Alderbrook", status: "billable" })).body.entries;
    assert.deepEqual(free.map((e) => e.description), ["Added later"]);
    assert.equal(mailed, 0);
  });

  test("only an invoice, only one that exists", async () => {
    const call = await proAccount();
    await call("PATCH", "/v1/settings", {}, { name: "Maya Lindqvist" });
    await call("PUT", "/v1/clients/Alderbrook", {}, { rate: 100 });
    assert.equal((await call("POST", "/v1/documents/nope/reissue")).status, 404);
    const sheet = await call("POST", "/v1/documents", {}, { ...DEC, make: ["timesheet"] });
    const r = await call("POST", `/v1/documents/${sheet.body.document.id}/reissue`);
    assert.deepEqual([r.status, r.body.error], [409, "Only an invoice can be reissued."]);
  });
});

describe("no work report", () => {
  test("the API refuses to make one, naming the two documents; a report made before still verifies", async () => {
    const call = await proAccount();
    await call("PUT", "/v1/clients/Northwind", {}, { rate: 100 });
    for (const preview of [undefined, "files"]) {
      const r = await call("POST", "/v1/documents", {}, { client: "Northwind", from: "2026-12-01", to: "2026-12-31", make: ["report"], ...(preview ? { preview } : {}) });
      assert.equal(r.status, 400);
      assert.match(r.body.error, /There is no work report: Workstub makes two documents, the timesheet and the invoice\./);
    }
    // Made with a fixed key while reports existed (tests/fixtures/old-report.pdf): still valid.
    const old = readFileSync(new URL("./fixtures/old-report.pdf", import.meta.url));
    const proof = await checkSeal(old, "6kpsY-KcUgq-9VB7Ey7F-ZVHdq6-vnuSQh7qaRRG0iw");
    assert.equal(proof.status, "valid");
    assert.equal(proof.proof.doc, "report");
  });
});
