// Report a problem: the app's form (the account menu, and the footer's link when signed in), the
// API's rate limit as the form shows it, and the owner's pings as the fake alerts topic keeps them
// (/fake/pings): a computer's first sync says its OS and plugin version.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { closeBrowser, idle, page, signIn, siteSessionOf, startServer, user } from "./harness.mjs";

const VERSION = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")).version;
const SHOTS = process.env.WORKSTUB_SHOTS; // a folder for the form's screenshot, when given

let server;
before(async () => { server = await startServer(); });
after(async () => { await closeBrowser(); server.stop(); });

const pings = async () => (await server.fake("/fake/pings")).json();
const reportOf = async (email) => (await pings()).filter((m) => m.subject === "Workstub: problem report" && m.message.includes(`Reply to: ${email}\n`));

async function signedIn(email, width) {
  const u = user(server);
  assert.equal((await signIn(server, u, email)).code, 0);
  const p = await page({ width });
  await p.goto(server.url + "/contact");
  await p.evaluate((s) => { localStorage.setItem("ws-consent", "no"); localStorage.setItem("ws-session", s); }, await siteSessionOf(server, u));
  return { u, p };
}
const dialogOf = (p) => p.getByRole("dialog", { name: "Report a problem" });
async function openFromMenu(p) {
  await p.goto(server.url + "/app");
  await idle(p);
  await p.locator(".usermenu summary").click();
  await p.locator(".usermenu").getByRole("button", { name: "Report a problem" }).click();
  await dialogOf(p).waitFor();
}

for (const width of [390, 1280]) {
  test(`at ${width}: open the form from the account menu, write, send, see "Sent"`, async () => {
    const email = `report-${width}@example.com`;
    const { p } = await signedIn(email, width);
    await openFromMenu(p);
    // The last error the app saw goes with the details.
    await p.evaluate(() => window.dispatchEvent(new ErrorEvent("error", { message: "Fake failure for the report" })));
    const d = dialogOf(p);
    assert.equal(await d.getByLabel("Include details").isChecked(), true, "details are included by default");
    await d.getByLabel("What happened?").fill("The overview shows no hours for yesterday.");
    if (width === 390 && SHOTS) { mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: `${SHOTS}/report-form-390.png` }); }
    const box = await d.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= width + 0.5, `the form fits the screen: ${JSON.stringify(box)}`);
    await d.getByRole("button", { name: "Send" }).click();
    await d.getByText("Sent", { exact: true }).waitFor();
    if (width === 390 && SHOTS) await p.screenshot({ path: `${SHOTS}/report-sent-390.png` });
    const [m, ...more] = await reportOf(email);
    assert.deepEqual(more, []);
    assert.match(m.message, /The overview shows no hours for yesterday\./);
    assert.ok(m.message.includes(`App version: ${VERSION}`), m.message);
    assert.match(m.message, /Page: \/app\b/);
    assert.match(m.message, /Browser: .*Chrome/);
    assert.match(m.message, /Last error: Fake failure for the report/);
    // Closed and opened again: a new, empty form.
    await d.getByRole("button", { name: "Close" }).click();
    await d.waitFor({ state: "hidden" });
    await p.locator(".usermenu summary").click();
    await p.locator(".usermenu").getByRole("button", { name: "Report a problem" }).click();
    assert.equal(await d.getByLabel("What happened?").inputValue(), "");
    assert.deepEqual(p.errors, []);
  });
}

test("without details: only what happened is sent; the 6th report in an hour is refused, said in the form", async () => {
  const email = "report-limit@example.com";
  const { u, p } = await signedIn(email, 1280);
  const session = await siteSessionOf(server, u);
  await openFromMenu(p);
  const d = dialogOf(p);
  await d.getByLabel("Include details").uncheck();
  await d.getByLabel("What happened?").fill("No details, please.");
  await d.getByRole("button", { name: "Send" }).click();
  await d.getByText("Sent", { exact: true }).waitFor();
  const [m] = await reportOf(email);
  assert.doesNotMatch(m.message, /Details:|App version|Browser/);
  for (let i = 0; i < 4; i++) assert.equal((await server.api("POST", "/v1/problems", { what: `From a script ${i}` }, session)).status, 200);
  await d.getByRole("button", { name: "Close" }).click();
  await p.locator(".usermenu summary").click();
  await p.locator(".usermenu").getByRole("button", { name: "Report a problem" }).click();
  await d.getByLabel("What happened?").fill("One too many.");
  await d.getByRole("button", { name: "Send" }).click();
  await d.getByRole("alert").filter({ hasText: /Too many/ }).waitFor();
  assert.equal(await d.getByText("Sent", { exact: true }).isVisible(), false);
  assert.equal((await reportOf(email)).length, 5);
});

test("the site's footer: Report a bug always; Report a problem only signed in, and it opens the form", async () => {
  const p = await page({ width: 1280 });
  await p.goto(server.url + "/docs");
  const footer = p.locator("footer");
  assert.equal(await footer.getByRole("link", { name: "Report a bug" }).getAttribute("href"), "https://github.com/bureaucrat-ca/workstub/issues");
  assert.equal(await footer.getByRole("link", { name: "Report a problem" }).count(), 0, "signed out: not there");
  const { p: q } = await signedIn("report-footer@example.com", 1280);
  await q.goto(server.url + "/docs");
  const link = q.locator("footer").getByRole("link", { name: "Report a problem" });
  assert.equal(await q.locator("footer").getByRole("link", { name: "Report a bug" }).count(), 1);
  await link.click();
  await dialogOf(q).waitFor();
  assert.equal(await q.evaluate(() => location.search), "", "the address is clean again");
  assert.deepEqual(q.errors, []);
});

test("the owner hears of a new account and of its first computer, with the plugin's version and OS", async () => {
  const email = "pings-computer@example.com";
  const u = user(server);
  assert.equal((await signIn(server, u, email)).code, 0);
  const mine = (await pings()).filter((m) => m.message.includes(email));
  assert.deepEqual(mine.map((m) => m.subject).sort(), ["Workstub: new account", "Workstub: new computer"]);
  const computer = mine.find((m) => m.subject === "Workstub: new computer").message;
  assert.ok(computer.includes(`plugin ${VERSION}`), computer);
  assert.ok(computer.includes(`OS ${process.platform}-${process.arch}`), computer);
  assert.equal(JSON.parse(u.ws("status", "--json").out).sync.lastError, null, "the sync worked");
});
