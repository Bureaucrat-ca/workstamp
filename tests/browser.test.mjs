import assert from "node:assert/strict";
import { test } from "node:test";
import { browserCommand } from "../lib/browser.mjs";

// The sign-in URL carries & (query parameters): cmd.exe would split there and run the rest as
// commands. Every opener gets the URL as one argument, through no shell.
const url = "https://workstub.dev/oauth/authorize?a=1&b=2&calc.exe=%22x%22";

test("the browser is opened with the URL as one argument, through no shell", () => {
  assert.deepEqual(browserCommand("win32", url), ["rundll32.exe", ["url.dll,FileProtocolHandler", url]]);
  assert.deepEqual(browserCommand("darwin", url), ["open", [url]]);
  assert.deepEqual(browserCommand("linux", url), ["xdg-open", [url]]);
  for (const p of ["win32", "darwin", "linux"]) assert.ok(!["cmd", "cmd.exe", "sh", "powershell"].includes(browserCommand(p, url)[0]));
});

test("only http and https URLs are opened", () => {
  for (const bad of ["file:///etc/passwd", "javascript:alert(1)", "-a Calculator", "ms-settings:", "\\\\host\\share"]) assert.equal(browserCommand("linux", bad), null, bad);
  assert.ok(browserCommand("win32", "http://127.0.0.1:8080/x"));
});
