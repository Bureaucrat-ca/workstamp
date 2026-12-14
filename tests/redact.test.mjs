// The helper redacts what it shows from chats (workstub chat) with the recorder's own rules:
// lib/redact.mjs is hooks/record.awk's redact(), held to its bytes here.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { redact } from "../lib/redact.mjs";
import { cases } from "./fixtures/recorder/cases.mjs";

const AWK = fileURLToPath(new URL("../hooks/record.awk", import.meta.url));

// record.awk's redact() on each line: a driver whose END runs first and exits before record.awk's.
function awkRedact(lines) {
  const dir = mkdtempSync(join(tmpdir(), "ws-redact-"));
  writeFileSync(join(dir, "in.txt"), lines.join("\n") + "\n");
  writeFileSync(join(dir, "driver.awk"), 'END { while ((getline line < f) > 0) print redact(line); exit }\n');
  const r = spawnSync("awk", ["-v", `f=${join(dir, "in.txt")}`, "-f", join(dir, "driver.awk"), "-f", AWK], { input: "", encoding: "utf8", env: { ...process.env, LC_ALL: "C" } });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.split("\n").slice(0, lines.length);
}

const strings = (v, out = []) => { if (typeof v === "string") out.push(...v.split("\n")); else if (v && typeof v === "object") for (const x of Object.values(v)) strings(x, out); return out; };
const PROSE = [
  "Set STRIPE_SECRET_KEY=sk_live\u005fabcdefghijklmnopqrstuvwx in .env, then run npm test.",
  "The OAuth token flow fails: Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJlc2lnbmF0dXJl here",
  "password: \"hunter2 and more\" then api_key 'abc def' and --token=xyz123",
  "Zoë's café: naïve résumé, then ghp_abcdefghijklmnopqrstuvwxyz0123456789 and AKIAABCDEFGHIJKLMNOPQ",
  "mongodb+srv://admin:pa55word@cluster0.example.net/db and https://example.com/ok",
  "aws_secret wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY/rest and a/b/c/d",
  "hash 9f8e7d6c5b4a39281706f5e4d3c2b1a0ffeeddcc and slug 2026-client-site-redesign-phase-two-final",
  "-----BEGIN OPENSSH PRIVATE KEY-----b3BlbnNzaC1rZXktdjEAAAA-----END OPENSSH PRIVATE KEY----- done",
  "author: Ada; secret= ; TOKEN=[redacted]x; Basic dXNlcjpwYXNzd29yZDEyMzQ=",
  "",
  "   ",
];

test("redact() matches the recorder's, byte for byte", () => {
  const lines = [...new Set([...strings(cases), ...PROSE])].filter((l) => !l.includes("\r"));
  const want = awkRedact(lines);
  for (const [i, l] of lines.entries()) assert.equal(redact(l), want[i], `input: ${JSON.stringify(l)}`);
});

test("redact() strips the usual secrets and keeps ordinary text", () => {
  assert.equal(redact("export OPENAI_API_KEY=sk-proj-abcdefghijklmnopqrstuvwx"), "export OPENAI_API_KEY=[redacted]");
  assert.equal(redact("git clone https://user:hunter2pass@github.com/x/y"), "git clone [redacted]github.com/x/y");
  assert.equal(redact("Fixed the invoice table on small screens."), "Fixed the invoice table on small screens.");
  assert.equal(redact("src/components/InvoiceTable.tsx"), "src/components/InvoiceTable.tsx");
});
