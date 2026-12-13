// The app on this computer (workstub app), driven in a real browser: change recorded work, add
// work by hand, choose what goes on an invoice and download it, change your business details.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { request } from "node:http";
import { createServer } from "node:net";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { closeBrowser, page, user } from "./harness.mjs";

const ROOT = new URL("../../", import.meta.url).pathname;
let u, proc, url, base;

const freePort = () => new Promise((resolve) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const day = (d) => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), d, 10); };

before(async () => {
  u = user();
  const folder = u.work("alder");
  u.record({ id: "alpha", cwd: folder, start: day(1), minutes: 50, files: ["src/cart.ts"] });
  u.record({ id: "beta", cwd: folder, start: day(2), minutes: 95, files: ["src/api.ts"] });
  assert.equal(u.ws("setup", "--from", "Maya Lindqvist").code, 0);
  assert.equal(u.ws("client", "add", "Alderbrook", "--rate", "100").code, 0);
  assert.equal(u.ws("assign", "claude-code-alpha", "Alderbrook").code, 0);
  u.record({ id: "gamma", cwd: u.work("elsewhere"), start: day(3), minutes: 30, files: ["notes.md"] });
  const port = await freePort();
  proc = spawn("node", [join(ROOT, "bin/workstub.mjs"), "app", "--no-open", "--port", String(port)], { env: u.env, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  url = await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("app didn't start:\n" + log)), 10_000);
    const read = (d) => { log += d; const m = /http:\/\/\S+/.exec(log); if (m) { clearTimeout(t); resolve(m[0]); } };
    proc.stdout.on("data", read);
    proc.stderr.on("data", read);
  });
  base = new URL(url).origin;
});
after(async () => { proc?.kill(); await closeBrowser(); });

const saved = (p, method) => p.waitForResponse((r) => r.url().includes("/v1/") && r.request().method() === method);

test("the API needs the app's token and refuses other host names", async () => {
  assert.equal((await fetch(base + "/v1/settings")).status, 401);
  assert.equal((await fetch(base + "/v1/settings", { headers: { Authorization: "Bearer wrong" } })).status, 401);
  const status = await new Promise((resolve, reject) => request(base + "/v1/settings", { headers: { Host: "evil.example" } }, (res) => { res.resume(); resolve(res.statusCode); }).on("error", reject).end());
  assert.equal(status, 403);
});

test("work: change a description and billed hours, they stay after reload; add work by hand", async () => {
  const p = await page();
  await p.goto(url);
  assert.ok(!p.url().includes("local="), "the token leaves the address bar");
  const first = p.locator("#w-rows tr").first();
  await first.waitFor();
  assert.equal(await p.locator("#w-rows tr").count(), 2);
  assert.equal(await first.locator("td").nth(3).textContent(), "0:50");

  let r = saved(p, "PATCH");
  await first.getByLabel(/^Description/).fill("Fixed the cart total");
  await first.getByLabel(/^Description/).press("Tab");
  await r;
  r = saved(p, "PATCH");
  await p.locator("#w-rows tr").first().getByLabel(/^Billed hours/).fill("1.25");
  await p.locator("#w-rows tr").first().getByLabel(/^Billed hours/).press("Tab");
  await r;

  await p.reload();
  const row = p.locator("#w-rows tr").first();
  await row.waitFor();
  assert.equal(await row.getByLabel(/^Description/).inputValue(), "Fixed the cart total");
  assert.equal(await row.getByLabel(/^Billed hours/).inputValue(), "1.25");
  assert.equal(await row.locator(".edited").count(), 2, "both changes are marked");
  assert.equal(await row.getByRole("button", { name: /^Delete/ }).count(), 0, "recorded work can't be deleted");

  // Back to the recorded hours, then add an hour by hand.
  r = saved(p, "PATCH");
  await row.getByRole("button", { name: "Back to recorded hours" }).click();
  await r;
  assert.equal(await p.locator("#w-rows tr").first().getByLabel(/^Billed hours/).inputValue(), "0.75");
  await p.selectOption("#a-client", "Alderbrook");
  await p.fill("#a-hours", "0.5");
  await p.fill("#a-desc", "Call about the launch");
  await p.getByRole("button", { name: "Add", exact: true }).click();
  await p.waitForSelector("#w-rows :text('added by hand')");
  assert.equal(await p.locator("#w-rows tr").count(), 3);
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("make: leave an entry out, totals follow; the invoice downloads", async () => {
  const p = await page({ width: 390 });
  await p.goto(url);
  await p.click("#tab-make");
  await p.waitForSelector("#m-totals tr");
  const total = () => p.locator("#m-totals tr").last().locator("td").last().textContent();
  const before = await total();
  const r = saved(p, "POST");
  await p.locator("#m-rows input[type=checkbox]").first().uncheck();
  await r;
  await p.waitForFunction((b) => document.querySelector("#m-totals tr:last-child td:last-child").textContent !== b, before);
  assert.notEqual(await total(), before);

  await p.getByRole("checkbox", { name: "Timesheet" }).uncheck();
  await p.getByRole("checkbox", { name: "Work report" }).uncheck();
  const download = p.waitForEvent("download");
  await p.getByRole("button", { name: "Make" }).click();
  const file = await download;
  assert.match(file.suggestedFilename(), /\.pdf$/);
  assert.equal(await p.getByRole("button", { name: /^Email to/ }).count(), 0, "this computer has no mail service");
  await p.waitForSelector("#d-rows tr:has-text('Alderbrook')");
  assert.match(await p.textContent("#d-rows tr"), /invoice-.*\.pdf/, "what was made is listed");
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("settings: change the business name", async () => {
  const p = await page();
  await p.goto(url);
  await p.click("#tab-settings");
  await p.waitForFunction(() => document.querySelector("#s-name").value === "Maya Lindqvist");
  await p.fill("#s-name", "Lindqvist Studio");
  assert.equal(await p.getByRole("checkbox", { name: "Keep each session's chat" }).isChecked(), false, "off by default");
  await p.getByRole("checkbox", { name: "Keep each session's chat" }).check();
  await p.getByRole("button", { name: "Save" }).first().click();
  await p.waitForSelector("#s-biz .status:has-text('Saved')");
  await p.reload();
  await p.waitForFunction(() => document.querySelector("#s-name").value === "Lindqvist Studio");
  assert.equal(await p.getByRole("checkbox", { name: "Keep each session's chat" }).isChecked(), true);
  assert.match(u.ws("setup").out, /Lindqvist Studio · .* · chats kept/);
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("who is this for: unassigned work comes first; a new client is named there; any entry's client can change", async () => {
  const p = await page();
  await p.goto(url);
  const ask = p.locator("#w-ask-rows tr");
  await ask.first().waitFor();
  assert.equal(await ask.count(), 1, "only the session from a folder with no choice yet");
  assert.equal(await p.locator("#w-rows tr").count(), 3, "beta followed alpha automatically");
  assert.equal(await p.locator("#w-rows .tag:text-is('auto')").count(), 1);

  await ask.first().getByLabel(/^Who is this for/).selectOption({ label: "New client…" });
  await ask.first().getByLabel(/^New client,/).fill("Birchwood");
  let r = saved(p, "PATCH");
  await ask.first().getByRole("button", { name: "Add", exact: true }).click();
  await r;
  await p.waitForFunction(() => document.querySelector("#w-ask").hidden);
  assert.equal(await p.locator("#w-rows tr").count(), 4);
  assert.ok((await p.locator("#a-client option").allTextContents()).includes("Birchwood"), "the new client is everywhere");

  // Its entry's client can change again: not client work.
  const row = p.locator("#w-rows tr", { has: p.locator("option:checked", { hasText: "Birchwood" }) });
  r = saved(p, "PATCH");
  await row.getByLabel(/^Client,/).selectOption({ label: "Not client work" });
  await r;
  await p.waitForFunction(() => [...document.querySelectorAll("#w-rows select")].some((s) => s.selectedOptions[0]?.textContent === "Not client work"));
  assert.match(u.ws("log").out, /not client/);
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("settings: the recovery code is hidden until shown, and can be copied and downloaded", async () => {
  const p = await page();
  await p.goto(url);
  await p.click("#tab-settings");
  await p.getByText("No record key on this computer yet").waitFor();
  const code = "0123-4567-89AB-CDEF-GHJK-MNPQ-RSTV-WXYZ-0123-4567-89AB-CDEF-GHJ0";
  assert.match(u.ws("key", "--use", code).out, /Record key saved/);
  await p.reload();
  await p.click("#tab-settings");
  await p.getByRole("button", { name: "Show" }).waitFor();
  assert.ok(!(await p.content()).includes(code), "not on the page until shown");
  await p.getByRole("button", { name: "Show" }).click();
  assert.equal(await p.textContent("#s-code"), code);
  await p.getByRole("button", { name: "Hide" }).click();
  assert.ok(!(await p.textContent("#s-code")).includes("0123"));
  await p.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
  await p.getByRole("button", { name: "Copy" }).click();
  await p.getByText("Copied.").waitFor();
  assert.equal(await p.evaluate(() => navigator.clipboard.readText()), code);
  const [file] = await Promise.all([p.waitForEvent("download"), p.getByRole("button", { name: "Download" }).click()]);
  assert.equal(file.suggestedFilename(), "workstub-recovery-code.txt");
  const { readFileSync } = await import("node:fs");
  assert.match(readFileSync(await file.path(), "utf8"), new RegExp(code));
  assert.equal((await fetch(base + "/local/recovery-code")).status, 401, "only with the app's token");
  assert.deepEqual(p.errors, []);
  await p.close();
});
