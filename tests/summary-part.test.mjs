// An imported part of a session (<id>.import-N) is described by the session's summary.
import "./tmp.mjs";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("an imported part takes its session's description, unless it has its own", async () => {
  process.env.WORKSTUB_HOME = mkdtempSync(join(tmpdir(), "ws-sum-"));
  const { saveSummary, summaryOf } = await import("../lib/clients.mjs");
  saveSummary({ id: "abc" }, "Fixed the load balancer");
  assert.equal(summaryOf({ id: "abc.import-1" }), "Fixed the load balancer");
  saveSummary({ id: "abc.import-2" }, "Its own");
  assert.equal(summaryOf({ id: "abc.import-2" }), "Its own");
});
