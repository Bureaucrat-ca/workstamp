// workstub session: files touched are shown from the session's folder, whichever system wrote the record.
import assert from "node:assert/strict";
import { test } from "node:test";
import { inFolder } from "../lib/review.mjs";

test("files inside the session's folder are shown from it, Windows paths too", () => {
  assert.equal(inFolder("C:\\work\\acme\\src\\a.ts", "C:\\work\\acme"), "src\\a.ts");
  assert.equal(inFolder("C:\\work\\acme\\src\\a.ts", "C:\\work\\acme\\"), "src\\a.ts");
  assert.equal(inFolder("C:\\work\\acme-old\\a.ts", "C:\\work\\acme"), "C:\\work\\acme-old\\a.ts");
  assert.equal(inFolder("/w/acme/src/a.ts", "/w/acme"), "src/a.ts");
  assert.equal(inFolder("src/a.ts", "/w/acme"), "src/a.ts");
  assert.equal(inFolder("/etc/hosts", null), "/etc/hosts");
});
