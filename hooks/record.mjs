#!/usr/bin/env node
// Hook entry point for every agent: reads the hook payload on stdin, writes one event.
// Usage in a manifest: node record.mjs <agent>
// Never blocks the agent: any failure is swallowed and the hook exits 0 with no output.
import { toEvent } from "../lib/event.mjs";
import { append } from "../lib/store.mjs";

// The agent name is the last argument, run either as `node record.mjs <agent>` or through
// `node -e "import(...)" <agent>` (how the manifests call it, so paths work on Windows too).
const last = process.argv.at(-1);
const agent = last && !last.endsWith("record.mjs") && process.argv.length > 1 ? last : "unknown";
let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => (input += d));
process.stdin.on("end", () => {
  try {
    const event = toEvent(agent, JSON.parse(input || "{}"));
    if (event) append(event);
  } catch (e) {
    if (process.env.WORKSTAMP_DEBUG) process.stderr.write(`workstamp: ${e.message}\n`);
  }
  process.exit(0);
});
