// Imported first by every test file that makes temporary folders: its process gets a folder of its
// own, which tmpdir() and the processes it starts then use, removed when the process ends. So a
// file run alone (node --test tests/x.test.mjs) leaves nothing behind either, not only the npm
// scripts (scripts/with-tmp.sh). tests/tmp.test.mjs checks that no file forgets it.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { constants, tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "ws-test-"));
for (const name of ["TMPDIR", "TEMP", "TMP"]) process.env[name] = dir;

process.on("exit", () => {
  // Windows refuses to delete a file a process still has open: tried again for a moment.
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch (e) { console.error(`left ${dir}: ${e.message}`); }
  // The recorder starts the helper in the background (a sync, say): one still running makes its
  // folder again to write in it. Removed for 10 more seconds, without keeping anyone waiting.
  if (process.platform !== "win32") spawn("sh", ["-c", 'for i in 1 2 3 4 5 6 7 8 9 10; do sleep 1; rm -rf "$1"; done', "sh", dir], { cwd: "/", detached: true, stdio: "ignore" }).unref();
});
// Stopped (Ctrl-C, the runner's timeout): a signal alone would skip "exit".
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.once(signal, () => process.exit(128 + constants.signals[signal]));
