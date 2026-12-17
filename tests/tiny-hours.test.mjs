// A few seconds of work read "< 0.01 h", never "0.00 h": in the session list.
import assert from "node:assert/strict";
import { test } from "node:test";
import { formatSessions } from "../lib/review.mjs";

const row = (g) => formatSessions({ from: "2026-12-15", to: "2026-12-15", total: 1, sessions: [{ short: "s_abc", agent: "claude-code", client: "Alder", from: "2026-12-15", to: "2026-12-15", billable: true, description: "Bump a version", ...g }] }).split("\n")[1];

test("the session list shows a few seconds as < 0.01 h, nothing as 0.00 h", () => {
  assert.match(row({ hours: 0, recorded: 0, ms: 10_000 }), /< 0\.01 h/);
  assert.match(row({ hours: 0, recorded: 0, ms: 0 }), / 0\.00 h/);
  assert.match(row({ hours: 0.5, recorded: 0.5, ms: 1_800_000 }), / 0\.50 h/);
});
