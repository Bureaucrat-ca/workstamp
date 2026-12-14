// Sessions that did nothing (no tool call, 0 h) that older helpers sent are left out of the
// account's entries, like the ones helpers no longer send.
import assert from "node:assert/strict";
import { test } from "node:test";
import { entriesIn } from "../lib/book.mjs";
import { isEmpty } from "../lib/deliver.mjs";

const rec = (session, recorded, work, files) => ({ key: `${session}|2026-12-09`, session, short: "s_" + session, agent: "claude-code", date: "2026-12-09", start: "2026-12-09T10:00:00Z", end: "2026-12-09T10:01:00Z", recorded, files, work, head: "a".repeat(64) });
const backend = (raw) => ({ recorded: async () => raw, read: async () => ({}) });

test("a session with no tool call and 0 h is empty; any tool call or a quarter hour is work", () => {
  assert.equal(isEmpty({ tools: 0, active: 60_000 }), true);
  assert.equal(isEmpty({ tools: 1, active: 60_000 }), false);
  assert.equal(isEmpty({ tools: 0, active: 10 * 60_000 }), false);
});

test("empty sessions already on the account are not listed", async () => {
  const raw = [rec("empty", 60_000, "0 tool calls across 0 files", 0), rec("short", 60_000, "3 tool calls across 1 file", 1), rec("talk", 20 * 60_000, "0 tool calls across 0 files", 0)];
  const list = await entriesIn(backend(raw), { from: "2026-12-01", to: "2026-12-31" });
  assert.deepEqual(list.map((e) => e.session).sort(), ["short", "talk"]);
});
