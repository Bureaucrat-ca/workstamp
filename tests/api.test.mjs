// The API (lib/api.mjs), run the same way against both books: this computer's files (free) and
// an account on the server (Professional). Sessions are recorded through the real hook.
process.env.TZ = "America/Toronto";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { recordSession } from "./sample.mjs";
import { api } from "../lib/api.mjs";
import { localBook } from "../lib/book-local.mjs";
import { records } from "../server/records.mjs";
import { memoryBlobs, memoryStore } from "../server/fakes.mjs";
import { createHash } from "node:crypto";

const dirs = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

// Two sessions in Alderbrook's folder: Dec 8 (50 min) and Dec 9 (95 min), one elsewhere.
function recordWork() {
  const home = mkdtempSync(join(tmpdir(), "ws-api-"));
  dirs.push(home);
  process.env.WORKSTAMP_HOME = home;
  recordSession({ id: "alpha", cwd: "/work/alder/app", start: "2026-12-08T10:00:00-05:00", minutes: 50, files: ["src/cart.ts"] });
  recordSession({ id: "beta", cwd: "/work/alder/app", start: "2026-12-09T13:00:00-05:00", minutes: 95, files: ["src/api.ts"] });
  recordSession({ id: "gamma", cwd: "/work/other", start: "2026-12-09T09:00:00-05:00", minutes: 30 });
  return home;
}

const books = {
  async local() {
    recordWork();
    const call = api(localBook(), { now: () => new Date("2026-12-14T15:00:00Z") });
    const r = await call("PUT", "/v1/clients/Alderbrook", {}, { folders: ["/work/alder"] });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return call;
  },
  async account() {
    // The server keeps the entries each computer synced; take them from a recorded computer.
    recordWork();
    const store = memoryStore();
    const email = "maya@example.com";
    const rec = records({ store, blobs: memoryBlobs(), mail: async () => {}, now: () => Date.parse("2026-12-14T15:00:00Z"), sign: () => "x", signBytes: () => "x", stamp: async () => null, bad: (m) => new Error(m) });
    await api(localBook())("PUT", "/v1/clients/Alderbrook", {}, { folders: ["/work/alder"] });
    const raw = await localBook().recorded("2026-12-01", "2026-12-31");
    assert.equal(raw.length, 2);
    const h = createHash("sha256").update(email).digest("hex");
    await store.put(`entries#${h}#2026-12`, Object.fromEntries(raw.map((e) => [e.key, e])));
    const call = api(rec.book(email), { now: () => new Date("2026-12-14T15:00:00Z") });
    assert.equal((await call("PUT", "/v1/clients/Alderbrook", {}, {})).status, 200);
    return call;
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
      assert.equal((await call("GET", "/v1/settings")).body.address, "12 Rue Example\nMontréal QC");
      for (const bad of [{ colour: "red" }, { currency: "dollars" }, { taxes: [{ name: "GST", rate: 500 }] }, { taxIds: [{ name: "VAT" }] }, { paymentTermsDays: -1 }]) {
        const r = await call("PATCH", "/v1/settings", {}, bad);
        assert.equal(r.status, 400, JSON.stringify(bad));
        assert.ok(r.body.error);
      }
    });

    test("clients: create, change some fields, list, delete", async () => {
      const call = await open();
      const c = await call("PUT", "/v1/clients/Northwind", {}, { rate: 120, email: "ap@northwind.example", taxId: "EU123", taxes: [], schedule: { invoice: "month" } });
      assert.equal(c.status, 200);
      const changed = await call("PUT", "/v1/clients/Northwind", {}, { rate: 130 });
      assert.equal(changed.body.rate, 130);
      assert.equal(changed.body.email, "ap@northwind.example");
      assert.deepEqual((await call("GET", "/v1/clients")).body.clients.map((x) => x.name).sort(), ["Alderbrook", "Northwind"]);
      assert.equal((await call("PUT", "/v1/clients/a%2Fb", {}, {})).status, 400);
      assert.equal((await call("PUT", "/v1/clients/X", {}, { schedule: { invoice: "daily" } })).status, 400);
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
      await call("PUT", "/v1/clients/Alderbrook", {}, { rate: 100, address: "1 Main St\nToronto ON", taxId: "987654321" });
      const [a, b] = (await call("GET", "/v1/entries", { from: "2026-12-01", to: "2026-12-31" })).body.entries;
      const extra = (await call("POST", "/v1/entries", {}, { client: "Alderbrook", date: "2026-12-10", hours: 0.5, description: "Call about the launch" })).body;

      const all = await call("POST", "/v1/documents", {}, { client: "Alderbrook", from: "2026-12-07", to: "2026-12-13", preview: true });
      assert.equal(all.status, 200, JSON.stringify(all.body));
      assert.equal(all.body.hours, 2.75);
      assert.equal(all.body.subtotal, 275);
      assert.deepEqual(all.body.taxes.map((t) => t.amount), [13.75, 27.43]);
      assert.equal(all.body.total, 316.18);

      const fewer = await call("POST", "/v1/documents", {}, { client: "Alderbrook", from: "2026-12-07", to: "2026-12-13", exclude: [b.key], preview: true });
      assert.equal(fewer.body.hours, 1.25);
      assert.equal(fewer.body.lines.length, 2);
      assert.equal((await call("GET", "/v1/documents")).body.documents.length, 0, "a preview saves nothing");

      await call("PATCH", `/v1/entries/${encodeURIComponent(a.key)}`, {}, { billable: false });
      const made = await call("POST", "/v1/documents", {}, { client: "Alderbrook", from: "2026-12-07", to: "2026-12-13" });
      assert.equal(made.status, 200, JSON.stringify(made.body));
      const names = made.body.files.map((f) => f.name);
      assert.ok(names.some((n) => n.endsWith(".xlsx")) && names.some((n) => n.startsWith("report-")) && names.some((n) => /^invoice-.*\.pdf$/.test(n)), names.join());
      const inv = JSON.parse(Buffer.from(made.body.files.find((f) => f.name.endsWith(".json")).data, "base64"));
      assert.deepEqual(inv.lines.map((l) => [l.date, l.hours, !!l.manual]), [["2026-12-09", 1.5, false], ["2026-12-10", 0.5, true]], "not billable: left off the invoice");
      assert.equal(inv.subtotal, 200);
      assert.equal(inv.total, 229.95);
      assert.equal(inv.to.taxId, "987654321");
      assert.equal(inv.from.taxIds[0].number, "123456789 RT0001");
      assert.equal(made.body.document.number, inv.number);
      assert.ok(made.body.files.find((f) => f.name.endsWith(".pdf")).data.length > 1000);

      const again = await call("POST", "/v1/documents", {}, { client: "Alderbrook", from: "2026-12-07", to: "2026-12-13", make: ["invoice"] });
      assert.equal(again.body.document.number, inv.number, "the same range keeps its invoice number");
      const other = await call("POST", "/v1/documents", {}, { client: "Alderbrook", from: "2026-12-07", to: "2026-12-10", make: ["invoice"] });
      assert.notEqual(other.body.document.number, inv.number);
      assert.equal((await call("GET", "/v1/documents")).body.documents.length, 3);

      assert.equal((await call("POST", "/v1/documents", {}, { client: "Alderbrook", from: "2026-12-20", to: "2026-12-07" })).status, 400);
      assert.equal((await call("POST", "/v1/documents", {}, { client: "Alderbrook", from: "2026-11-01", to: "2026-11-30" })).status, 409);
      assert.equal((await call("POST", "/v1/documents", {}, { client: "Alderbrook", from: "2026-12-07", to: "2026-12-13", make: ["poster"] })).status, 400);
      void extra;
    });
  });
}
