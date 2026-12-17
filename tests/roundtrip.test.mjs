// What is saved is what is read back. For every write in the API (lib/api.mjs: PATCH /v1/settings,
// PUT /v1/clients/<name>, POST and PATCH /v1/entries, PUT /v1/computers/<id>): every field it
// accepts is sent with a value that isn't its default, read back with GET and compared; then null
// clears each optional one and nothing else is lost. A field accepted but dropped, stored under
// one name and read under another (name/from, paymentTermsDays/dueDays), or missing from GET
// fails here. The same round trip through the MCP tools (server/mcp.mjs): whatever the app can set
// in Settings and on a client, the agent can set and read back too.
process.env.TZ = "America/Toronto";
import "./tmp.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { api } from "../lib/api.mjs";
import { CLIENT, SETTINGS } from "../lib/book.mjs";
import { localBook } from "../lib/book-local.mjs";
import { device } from "../lib/keys.mjs";
import { mcpResponse } from "../server/mcp.mjs";
import { cleanConfig, records } from "../server/records.mjs";
import { memoryBlobs, memoryStore } from "../server/fakes.mjs";
import { recordSession } from "./sample.mjs";

const NOW = () => new Date("2026-12-14T15:00:00Z");
const dirs = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

// Every settings field, none at its default. Kept in step with lib/book.mjs: SETTINGS.
export const FULL_SETTINGS = {
  name: "Primeau Consulting", address: { street: "12 Rue Principale", unit: "Bureau 200", city: "Gatineau", region: "QC", postal: "J8X 1A1", country: "CA" }, email: "billing@primeau.example", phone: "+1 613 555 0100",
  taxIds: [{ name: "GST/HST", number: "123456789RT0001" }, { name: "QST", number: "1234567890TQ0001" }],
  currency: "USD", paymentTermsDays: 45, taxes: [{ name: "GST", rate: 5, number: "123456789RT0001" }, { name: "QST", rate: 9.975 }],
  notes: "Thank you for your business.", locale: "fr-CA", keepChats: true, hideAmounts: true,
};
// Every client field, none at its default. Kept in step with lib/book.mjs: CLIENT.
export const FULL_CLIENT = {
  email: "ap@northwind.example", legalName: "Northwind Traders Inc.", contact: "Claire Dubé", rate: 137.5, currency: "EUR", address: { street: "400 Main Street", unit: "Suite 12", city: "Burlington", region: "VT", postal: "05401-1234", country: "US" }, taxId: "EU123456",
  taxes: [{ name: "VAT", rate: 21, number: "NL001" }, { name: "Levy", rate: 0.5 }], cycle: "2weeks", sendDaysBefore: 3, paymentTermsDays: 20, notes: "PO 4471", locale: "es-MX",
  feePerYear: 400000, feeFrom: "2026-11-16", feeUntil: "2027-11-15", invoiceDescription: "Consulting services: backend and ML infrastructure engineering",
  hoursPerWeek: 37.5, maxHours: 30, unpaid: [{ date: "2026-12-12", hours: 4, note: "Friday afternoon" }, { date: "2026-12-18", hours: 8 }],
};

// Two recorded sessions, in December 2026; the book on this computer and on the account.
function recordWork() {
  const home = mkdtempSync(join(tmpdir(), "ws-roundtrip-"));
  dirs.push(home);
  process.env.WORKSTUB_HOME = home;
  recordSession({ id: "alpha", cwd: "/work/alder", start: "2026-12-08T10:00:00-05:00", minutes: 50, files: ["src/cart.ts"] });
  recordSession({ id: "beta", cwd: "/work/other", start: "2026-12-09T13:00:00-05:00", minutes: 95, files: ["src/api.ts"] });
  device();
}
const books = {
  local: async () => { recordWork(); return api(localBook(), { now: NOW }); },
  account: async () => {
    recordWork();
    const store = memoryStore();
    const email = "maya@example.com";
    const rec = records({ store, blobs: memoryBlobs(), mail: async () => {}, now: () => NOW().getTime(), sign: () => "x", signBytes: () => "x", stamp: async () => null, bad: (m) => new Error(m) });
    const raw = await localBook().recorded("2026-12-01", "2026-12-31");
    await store.put(`entries#${createHash("sha256").update(email).digest("hex")}#2026-12`, Object.fromEntries(raw.map((e) => [e.key, e])));
    return api(rec.book(email), { now: NOW });
  },
};

// A call that must succeed: its body.
const ok = (handle) => async (method, path, body, query = {}) => {
  const r = await handle(method, path, query, body);
  assert.equal(r.status, 200, `${method} ${path} ${JSON.stringify(body)}: ${JSON.stringify(r.body)}`);
  return r.body;
};
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => k in o).map((k) => [k, o[k]]));
const nulls = (keys) => Object.fromEntries(keys.map((k) => [k, null]));
const RANGE = { from: "2026-12-01", to: "2026-12-31" };

test("the full settings and client cover every field the API accepts", () => {
  assert.deepEqual(Object.keys(FULL_SETTINGS).sort(), [...SETTINGS].sort());
  assert.deepEqual(Object.keys(FULL_CLIENT).sort(), [...CLIENT].sort());
});

// A computer's sync sends the settings back as it stores them (from, dueDays): every field survives
// the server's check of them (server/records.mjs: cleanConfig).
test("a computer's synced settings and clients keep every field", async () => {
  const handle = await books.local();
  const call = ok(handle);
  await call("PATCH", "/v1/settings", FULL_SETTINGS);
  await call("PUT", "/v1/clients/Northwind", FULL_CLIENT);
  const book = await localBook().read();
  const clean = cleanConfig({ profile: book.settings, clients: book.clients });
  assert.deepEqual(clean.profile, book.settings);
  const { opened, ...client } = book.clients.Northwind;
  assert.deepEqual(clean.clients.Northwind, { ...client, opened });
});

// Addresses typed before the fields, still on a computer: synced, each is read into the fields, or
// kept as typed when it doesn't parse cleanly; an address that isn't valid is refused with why.
test("a computer's synced addresses: typed ones parsed or kept as typed; an invalid one refused", () => {
  const odd = "Alderbrook Market Ltd.\n400 King Street West\nToronto ON M5V 1K4";
  const clean = cleanConfig({ profile: { from: "Maya", address: "3 Example Dr, Ottawa, Ontario, Canada, K1J6 E3" }, clients: { Alderbrook: { address: odd } } });
  assert.deepEqual(clean.profile.address, { street: "3 Example Dr", city: "Ottawa", region: "ON", postal: "K1J 6E3", country: "CA" });
  assert.equal(clean.clients.Alderbrook.address, odd);
  assert.throws(() => cleanConfig({ clients: { Alderbrook: { address: { street: "1 Main", city: "Ottawa", region: "ON", postal: "123" } } } }), /Alderbrook.*postal code/);
});

for (const [where, open] of Object.entries(books)) {
  describe(`round trip, on ${where === "local" ? "this computer" : "the account"}`, () => {
    test("PATCH /v1/settings: every field is read back as sent; one changed alone keeps the rest; null clears each", async () => {
      const call = ok(await open());
      assert.deepEqual(pick(await call("PATCH", "/v1/settings", FULL_SETTINGS), SETTINGS), FULL_SETTINGS, "the PATCH's answer");
      assert.deepEqual(pick(await call("GET", "/v1/settings"), SETTINGS), FULL_SETTINGS, "GET");
      await call("PATCH", "/v1/settings", { name: "Lindqvist Studio" });
      assert.deepEqual(pick(await call("GET", "/v1/settings"), SETTINGS), { ...FULL_SETTINGS, name: "Lindqvist Studio" });
      const optional = SETTINGS.filter((k) => k !== "name");
      await call("PATCH", "/v1/settings", nulls(optional));
      assert.deepEqual(pick(await call("GET", "/v1/settings"), SETTINGS), { name: "Lindqvist Studio" });
      await call("PATCH", "/v1/settings", { name: null });
      assert.deepEqual(pick(await call("GET", "/v1/settings"), SETTINGS), {});
    });

    test("PUT /v1/clients/<name>: every field is read back as sent, in the list and alone; one changed alone keeps the rest; null clears each", async () => {
      const call = ok(await open());
      assert.deepEqual(pick(await call("PUT", "/v1/clients/Northwind", FULL_CLIENT), CLIENT), FULL_CLIENT, "the PUT's answer");
      assert.deepEqual(pick(await call("GET", "/v1/clients/Northwind"), CLIENT), FULL_CLIENT, "GET one");
      assert.deepEqual(pick((await call("GET", "/v1/clients")).clients.find((c) => c.name === "Northwind"), CLIENT), FULL_CLIENT, "GET the list");
      await call("PUT", "/v1/clients/Northwind", { rate: 150 });
      assert.deepEqual(pick(await call("GET", "/v1/clients/Northwind"), CLIENT), { ...FULL_CLIENT, rate: 150 });
      // Taxes off (null: your default taxes) and none (an empty list) are different things.
      await call("PUT", "/v1/clients/Northwind", { taxes: [] });
      assert.deepEqual((await call("GET", "/v1/clients/Northwind")).taxes, []);
      await call("PUT", "/v1/clients/Northwind", nulls(CLIENT));
      assert.deepEqual(pick(await call("GET", "/v1/clients/Northwind"), CLIENT), {});
      // A new client with every field at once.
      assert.deepEqual(pick(await call("PUT", "/v1/clients/Fernhill%20Dental", FULL_CLIENT), CLIENT), FULL_CLIENT);
      assert.deepEqual(pick(await call("GET", "/v1/clients/Fernhill%20Dental"), CLIENT), FULL_CLIENT);
    });

    test("the invoice description's old name: feeDescription, sent or stored before the rename, is the invoiceDescription", async () => {
      const call = ok(await open());
      assert.equal((await call("PUT", "/v1/clients/Northwind", { feeDescription: "Retainer" })).invoiceDescription, "Retainer", "sent under its old name");
      const got = await call("GET", "/v1/clients/Northwind");
      assert.deepEqual([got.invoiceDescription, "feeDescription" in got], ["Retainer", false], "read back under its new name only");
      await call("PUT", "/v1/clients/Northwind", { invoiceDescription: null });
      assert.equal((await call("GET", "/v1/clients/Northwind")).invoiceDescription, undefined, "cleared");
    });

    test("PATCH /v1/entries/<key> on recorded work: hours, description, billable and client are read back; null goes back to what was recorded", async () => {
      const call = ok(await open());
      for (const n of ["Alderbrook", "Fernhill"]) await call("PUT", `/v1/clients/${n}`, {});
      const entry = async () => (await call("GET", "/v1/entries", undefined, RANGE)).entries.find((e) => e.session?.endsWith("alpha"));
      const before = await entry();
      const change = { hours: 2.75, description: "Fixed the cart total", billable: false, client: "Fernhill" };
      const answer = await call("PATCH", `/v1/entries/${encodeURIComponent(before.key)}`, change);
      assert.deepEqual(pick(answer, Object.keys(change)), change, "the PATCH's answer");
      assert.deepEqual(pick(await entry(), Object.keys(change)), change, "GET");
      assert.deepEqual((await entry()).edited, ["billable", "description", "hours"]);
      await call("PATCH", `/v1/entries/${encodeURIComponent(before.key)}`, { billable: true, client: "Alderbrook" });
      assert.deepEqual(pick(await entry(), Object.keys(change)), { ...change, billable: true, client: "Alderbrook" }, "one field changed keeps the others");
      await call("PATCH", `/v1/entries/${encodeURIComponent(before.key)}`, nulls(Object.keys(change)));
      const back = await entry();
      assert.deepEqual(pick(back, Object.keys(change)), pick(before, Object.keys(change)), "back to what was recorded");
      assert.deepEqual(back.edited, []);
    });

    test("POST and PATCH /v1/entries for work added by hand: every field is read back; DELETE removes it", async () => {
      const call = ok(await open());
      for (const n of ["Alderbrook", "Fernhill"]) await call("PUT", `/v1/clients/${n}`, {});
      const fields = ["client", "date", "hours", "description", "billable"];
      const added = { client: "Alderbrook", date: "2026-12-10", hours: 1.5, description: "Planning call", billable: false };
      const m = await call("POST", "/v1/entries", added);
      const read = async () => (await call("GET", "/v1/entries", undefined, RANGE)).entries.find((e) => e.key === m.key);
      assert.deepEqual(pick(m, fields), added, "the POST's answer");
      assert.deepEqual(pick(await read(), fields), added, "GET");
      const change = { client: "Fernhill", date: "2026-12-11", hours: 3.25, description: "On-site workshop", billable: true };
      assert.deepEqual(pick(await call("PATCH", `/v1/entries/${m.key}`, change), fields), change, "the PATCH's answer");
      assert.deepEqual(pick(await read(), fields), change, "GET");
      await call("PATCH", `/v1/entries/${m.key}`, { description: "" });
      assert.deepEqual(pick(await read(), fields), { ...change, description: "" }, "a description emptied");
      await call("DELETE", `/v1/entries/${m.key}`);
      assert.equal(await read(), undefined);
    });

    test("PUT /v1/computers/<id>: each answer is read back", async () => {
      const call = ok(await open());
      await call("PUT", "/v1/clients/Alderbrook", {});
      const id = "computer-0001";
      for (const client of ["Alderbrook", false, "several", null]) {
        assert.deepEqual(await call("PUT", `/v1/computers/${id}`, { client }), { id, client });
        assert.deepEqual((await call("GET", "/v1/computers")).computers.find((c) => c.id === id), { id, client });
      }
    });

    // The MCP server calls the same API; its tools' schemas must let every field through, both ways.
    test("MCP: update_settings and update_client set every field the app can; get_settings and list_clients read each back; null clears", async () => {
      const handle = await open();
      const run = async (method, path, query, body) => { const r = await handle(method, path, query, body); if (r.status !== 200) throw new Error(r.body.error); return r.body; };
      let id = 0;
      const tool = async (name, args = {}) => {
        const req = new Request("http://x/mcp", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name, arguments: args } }) });
        const { result, error } = await (await mcpResponse(req, run)).json();
        assert.ok(!error && !result.isError, `${name} ${JSON.stringify(args)}: ${JSON.stringify(error || result.content)}`);
        return JSON.parse(result.content[0].text);
      };
      await tool("update_settings", FULL_SETTINGS);
      assert.deepEqual(pick(await tool("get_settings"), SETTINGS), FULL_SETTINGS);
      // The app clears a text field with null and turns a switch off with false.
      const cleared = Object.fromEntries(SETTINGS.map((k) => [k, typeof FULL_SETTINGS[k] === "boolean" ? false : null]));
      await tool("update_settings", cleared);
      assert.deepEqual(pick(await tool("get_settings"), SETTINGS), { keepChats: false, hideAmounts: false });

      await tool("update_client", { name: "Northwind", ...FULL_CLIENT });
      const listed = async () => pick((await tool("list_clients")).clients.find((c) => c.name === "Northwind"), CLIENT);
      assert.deepEqual(await listed(), FULL_CLIENT);
      await tool("update_client", { name: "Northwind", ...nulls(CLIENT) });
      assert.deepEqual(await listed(), {});
      await tool("update_client", { name: "Northwind", feeDescription: "Retainer" }); // its old name
      assert.deepEqual(await listed(), { invoiceDescription: "Retainer" });
      await tool("update_client", { name: "Northwind", invoiceDescription: null });

      // Work: the app's entry screen and work added by hand, through the agent.
      await tool("update_client", { name: "Fernhill" });
      const entries = async () => (await tool("list_entries", RANGE)).entries;
      const rec = (await entries()).find((e) => e.session?.endsWith("alpha"));
      const change = { hours: 2.75, description: "Fixed the cart total", billable: false, client: "Fernhill" };
      await tool("update_entry", { key: rec.key, ...change });
      assert.deepEqual(pick((await entries()).find((e) => e.key === rec.key), Object.keys(change)), change);
      const m = await tool("add_entry", { client: "Northwind", date: "2026-12-10", hours: 1.5, description: "Planning call" });
      await tool("update_entry", { key: m.key, client: "Fernhill", hours: 2, description: "Workshop", billable: false });
      assert.deepEqual(pick((await entries()).find((e) => e.key === m.key), ["client", "hours", "description", "billable"]), { client: "Fernhill", hours: 2, description: "Workshop", billable: false });
      await tool("delete_entry", { key: m.key });
      assert.equal((await entries()).find((e) => e.key === m.key), undefined);
    });
  });
}
