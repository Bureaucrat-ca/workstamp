// The Work log's rows, in a real browser: sessions that ran at the same time say how many and lead
// to each other, never by session id; entries of no time (left off documents) wait behind a
// toggle at the end of the list.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { accountApi, closeBrowser, idle, page as newPage, signIn, siteSessionOf, startPlan, startServer, user } from "./harness.mjs";

let server, u;
const day = (d) => { const n = new Date(); const x = new Date(n.getFullYear(), n.getMonth(), d, 10); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; };

before(async () => {
  server = await startServer();
  u = user(server);
  // Two sessions in two folders, the second inside the first.
  u.record({ id: "beta", cwd: u.work("alder"), start: new Date(`${day(2)}T10:00:00`), minutes: 60, files: ["a.ts"] });
  u.record({ id: "gamma", cwd: u.work("fern"), start: new Date(`${day(2)}T10:15:00`), minutes: 30, files: ["b.ts"] });
  for (const [id, client] of [["beta", "Alderbrook"], ["gamma", "Fernhill"]]) assert.equal(u.ws("assign", `claude-code-${id}`, client).code, 0);
  await signIn(server, u, "maya@example.com");
  const api = accountApi(server, u);
  for (const c of ["Alderbrook", "Fernhill"]) assert.equal((await api("PUT", `/v1/clients/${c}`, { rate: 100 })).status, 200);
  await startPlan(server, u);
  assert.equal(u.ws("sync").code, 0);
  assert.equal((await api("POST", "/v1/entries", { client: "Alderbrook", date: day(1), hours: 0, description: "Quick check-in" })).status, 200);
});
after(async () => { server.stop(); await closeBrowser(); });

test("work log: Overlaps N sessions leads to them; no session ids or auto chips; no-time entries behind a toggle", async () => {
  const p = await newPage({ width: 390 });
  await p.goto(server.url + "/contact");
  await p.evaluate((s) => { localStorage.setItem("ws-session", s); localStorage.setItem("ws-consent", "no"); }, await siteSessionOf(server, u));
  await p.goto(server.url + "/app#work");
  await p.waitForFunction(() => document.querySelectorAll("#w-rows tr").length === 2);
  await idle(p);
  const text = await p.textContent("#w-list");
  assert.doesNotMatch(text, /same time as|\bauto\b/i);
  assert.doesNotMatch(text, /\b[0-9a-f]{6,}\b/, "no session ids");
  // Beta and gamma ran together: each says so, and the button marks the other.
  const chips = p.getByRole("button", { name: "Overlaps 1 session" });
  assert.equal(await chips.count(), 2);
  await p.locator("#w-rows tr", { hasText: "Fernhill" }).getByRole("button", { name: "Overlaps 1 session" }).click();
  assert.deepEqual(await p.$$eval("#w-rows tr.hl small", (s) => s.map((x) => x.textContent)), ["Alderbrook"]);
  // The 0 h entry: not in the list until asked for.
  assert.equal(await p.locator("#w-rows tr", { hasText: "Quick check-in" }).count(), 0);
  const toggle = p.locator("#w-notime");
  assert.equal(await toggle.textContent(), "Show 1 with no time");
  await toggle.click();
  await p.locator("#w-rows tr", { hasText: "Quick check-in" }).waitFor();
  assert.equal(await toggle.textContent(), "Hide 1 with no time");
  assert.ok((await toggle.boundingBox()).height >= 43.5, "44 px to touch on a phone");
  // The entry's own screen: how many, not which ids.
  await p.locator("#w-rows tr", { hasText: "Alderbrook" }).filter({ has: p.getByRole("button", { name: /^Overlaps/ }) }).getByRole("link", { name: /^View/ }).click();
  await p.waitForFunction(() => !document.querySelector("[data-view=entry]").hidden && document.querySelector("#e-facts").textContent);
  const facts = await p.textContent("#e-facts");
  assert.match(facts, /Overlaps1 session/);
  assert.doesNotMatch(facts, /\b[0-9a-f]{6,}\b|s_[0-9a-f]/, "no session ids");
  assert.equal(p.errors.length, 0, p.errors.join("\n"));
  await p.close();
});

test("invoiced work: a chip to its document, a status filter, no Edit, and left out of a new invoice in one line", async () => {
  const api = accountApi(server, u);
  assert.equal((await api("PATCH", "/v1/settings", { name: "Maya Lindqvist" })).status, 200);
  const made = await api("POST", "/v1/documents", { client: "Alderbrook", from: day(2), to: day(2), make: ["invoice"] });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const { number, id } = made.body.document;
  const p = await newPage({ width: 1280 });
  await p.goto(server.url + "/contact");
  await p.evaluate((s) => { localStorage.setItem("ws-session", s); localStorage.setItem("ws-consent", "no"); }, await siteSessionOf(server, u));
  await p.goto(server.url + "/app#work");
  await p.waitForFunction(() => document.querySelectorAll("#w-rows tr").length === 2);
  await idle(p);
  const alder = p.locator("#w-rows tr", { hasText: "Alderbrook" }), fern = p.locator("#w-rows tr", { hasText: "Fernhill" });
  const chip = alder.getByRole("link", { name: `Invoiced · ${number}` });
  assert.equal(await chip.getAttribute("href"), `#documents/${id}`);
  assert.equal(await alder.getByRole("link", { name: /^View/ }).count(), 0, "invoiced work is read-only");
  assert.equal(await fern.getByRole("link", { name: /^View/ }).count(), 1);
  assert.equal(await fern.getByRole("link", { name: /^Invoiced/ }).count(), 0);

  // The status filter, beside the others.
  assert.deepEqual(await p.$$eval("#w-status option", (o) => o.map((x) => x.textContent)), ["All", "Billable", "Invoiced", "Not billable"]);
  const only = async (status, want) => {
    await p.selectOption("#w-status", status);
    await p.waitForFunction((n) => document.querySelectorAll("#w-rows tr").length === n && document.querySelector("#w-list").hidden === (n === 0), want.length);
    await idle(p);
    return assert.deepEqual(await p.$$eval("#w-rows tr small", (s) => s.map((x) => x.textContent)), want, status);
  };
  await only("invoiced", ["Alderbrook"]);
  await only("billable", ["Fernhill"]);
  await only("not-billable", []);
  await only("", ["Fernhill", "Alderbrook"]);

  // The chip leads to the document.
  await chip.click();
  await p.waitForFunction(() => !document.querySelector("[data-view=documents]").hidden && document.querySelector("#d-rows tr.hl"));
  assert.match(await p.textContent("#d-rows tr.hl"), new RegExp(number));

  // A new invoice for the month leaves it out, in one line.
  await p.goto(server.url + "/app#make");
  await p.selectOption("#m-client", "Alderbrook");
  await p.waitForFunction(() => document.querySelector("#m-left")?.textContent);
  assert.equal(await p.textContent("#m-left"), "1 session already invoiced, left out");
  assert.equal(p.errors.length, 0, p.errors.join("\n"));
  await p.close();
});

test("work log on a phone: compact cards, each opened with View", async () => {
  const p = await newPage({ width: 390 });
  await p.goto(server.url + "/contact");
  await p.evaluate((s) => { localStorage.setItem("ws-session", s); localStorage.setItem("ws-consent", "no"); }, await siteSessionOf(server, u));
  await p.goto(server.url + "/app#work");
  await p.waitForFunction(() => document.querySelectorAll("#w-rows tr").length === 2);
  await idle(p);
  const rows = p.locator("#w-rows tr");
  for (let i = 0; i < 2; i++) {
    const r = rows.nth(i);
    const invoiced = await r.getByRole("link", { name: /^Invoiced/ }).count();
    assert.equal(await r.getByRole("link", { name: /^View/ }).count(), invoiced ? 0 : 1);
    assert.equal(await r.getByRole("link", { name: /^Edit/ }).count(), 0);
    // Less the day's heading over the first card of each day.
    const h = (await r.boundingBox()).height - await r.evaluate((tr) => tr.querySelector("td.c-day")?.getBoundingClientRect().height || 0);
    assert.ok(h <= 110, `row ${i} is ${h}px tall`); // 130 px with Edit on its own line
  }
  assert.doesNotMatch(await p.textContent("#w-rows"), /\bRecorded\b(?! ·)/, "Recorded as a source says nothing");
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("work log: days with their totals on a phone, a compact table on a desktop, the whole row opens the entry", async () => {
  const api = accountApi(server, u);
  assert.equal((await api("POST", "/v1/entries", { client: "Fernhill", date: day(3), hours: 2, description: "Planning call" })).status, 200);
  const p = await newPage({ width: 390 });
  await p.goto(server.url + "/contact");
  await p.evaluate((s) => { localStorage.setItem("ws-session", s); localStorage.setItem("ws-consent", "no"); }, await siteSessionOf(server, u));
  await p.goto(server.url + "/app#work");
  await p.waitForFunction(() => document.querySelectorAll("#w-rows tr").length === 3);
  await idle(p);
  // One heading per day, newest first, with the day's billed hours; the rows don't repeat the date.
  const days = await p.$$eval("#w-rows td.c-day", (ds) => ds.filter((d) => d.getBoundingClientRect().height > 0).map((d) => d.textContent));
  assert.equal(days.length, 2, days.join(", "));
  assert.match(days[0], /^\w{3} \d{1,2} · 2\.00 h$/);
  const second = await p.$$eval("#w-rows tr", (trs) => trs.slice(1).reduce((a, tr) => a + parseFloat(tr.querySelector("td.c-billed").textContent), 0).toFixed(2));
  assert.match(days[1], new RegExp(` · ${second.replace(".", "\\.")} h$`));
  assert.equal(await p.locator("#w-rows td.c-date").first().isVisible(), false);
  // The whole row opens the entry; invoiced work stays put.
  await p.locator("#w-rows tr", { hasText: "Alderbrook" }).locator(".desc").click();
  assert.equal(await p.evaluate(() => location.hash), "#work");
  await p.locator("#w-rows tr", { hasText: "Planning call" }).locator(".desc").click();
  await p.waitForFunction(() => location.hash.startsWith("#entry/") && !document.querySelector("[data-view=entry]").hidden);
  assert.equal(await p.inputValue("#e-desc"), "Planning call");
  // A desktop: no day headings, the date in its column, rows no taller than 64 px.
  await p.setViewportSize({ width: 1280, height: 900 });
  await p.goto(server.url + "/app#work");
  await p.waitForFunction(() => document.querySelectorAll("#w-rows tr").length === 3);
  await idle(p);
  assert.equal(await p.locator("#w-rows td.c-day:visible").count(), 0);
  assert.equal(await p.locator("#w-rows td.c-date").first().isVisible(), true);
  const tallest = await p.$$eval("#w-rows tr", (trs) => Math.max(...trs.filter((tr) => !tr.querySelector(".tags .badge")).map((tr) => tr.getBoundingClientRect().height)));
  assert.ok(tallest <= 64, `rows are ${tallest}px tall`);
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("create documents: work, then which documents, then the preview, then Make, in that order on a phone", async () => {
  const p = await newPage({ width: 390 });
  await p.goto(server.url + "/contact");
  await p.evaluate((s) => { localStorage.setItem("ws-session", s); localStorage.setItem("ws-consent", "no"); }, await siteSessionOf(server, u));
  await p.goto(server.url + "/app#make");
  await p.selectOption("#m-client", "Fernhill");
  await p.waitForSelector("#m-pages canvas");
  await idle(p);
  const tops = await p.evaluate(() => ["#m-rows", "#m-make", "#m-pages", "#m-go"].map((s) => document.querySelector(s).getBoundingClientRect().top));
  assert.deepEqual([...tops].sort((a, b) => a - b), tops, "in reading order");
  assert.deepEqual(await p.$$eval("[data-view=make] h2", (hs) => hs.map((h) => h.textContent)), ["1. Work", "2. Documents", "3. Preview"]);
  assert.ok((await p.locator("#m-go").boundingBox()).height >= 43.5);
  assert.deepEqual(p.errors, []);
  await p.close();
});
