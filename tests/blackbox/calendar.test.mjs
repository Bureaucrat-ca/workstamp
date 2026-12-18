// The Work log's calendar, in a real browser: the month, a day's work beside it (under it on a
// phone), each day its own address, and the List of every entry in some dates.
import "../tmp.mjs";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { accountApi, closeBrowser, idle, page as newPage, signIn, siteSessionOf, startPlan, startServer, user } from "./harness.mjs";

let server, u, session;
const pad = (n) => String(n).padStart(2, "0");
const iso = (x) => `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
const day = (d) => { const n = new Date(); return iso(new Date(n.getFullYear(), n.getMonth(), d, 10)); };
const today = iso(new Date());
// A day of this month without work, not today.
const quiet = [5, 6, 7, 8].map(day).find((d) => d !== today);

before(async () => {
  server = await startServer();
  u = user(server);
  // Two sessions on the 2nd, the second inside the first; work added by hand on the 3rd.
  u.record({ id: "beta", cwd: u.work("alder"), start: new Date(`${day(2)}T10:00:00`), minutes: 60, files: ["a.ts"] });
  u.record({ id: "gamma", cwd: u.work("fern"), start: new Date(`${day(2)}T10:15:00`), minutes: 30, files: ["b.ts"] });
  for (const [id, client] of [["beta", "Alderbrook"], ["gamma", "Fernhill"]]) assert.equal(u.ws("assign", `claude-code-${id}`, client).code, 0);
  await signIn(server, u, "maya@example.com");
  const api = accountApi(server, u);
  for (const c of ["Alderbrook", "Fernhill"]) assert.equal((await api("PUT", `/v1/clients/${c}`, { rate: 100 })).status, 200);
  await startPlan(server, u);
  assert.equal(u.ws("sync").code, 0);
  assert.equal((await api("POST", "/v1/entries", { client: "Fernhill", date: day(3), hours: 2, description: "Planning call" })).status, 200);
  session = await siteSessionOf(server, u);
});
after(async () => { server.stop(); await closeBrowser(); });

async function open(width, hash = "#work") {
  const p = await newPage({ width });
  await p.goto(server.url + "/contact");
  await p.evaluate((s) => { sessionStorage.clear(); localStorage.setItem("ws-session", s); localStorage.setItem("ws-consent", "no"); }, session);
  await p.goto(server.url + "/app" + hash);
  if (hash.startsWith("#work")) await p.waitForFunction(() => document.querySelectorAll("#w-cal [data-date]").length >= 28);
  await idle(p);
  return p;
}
const cell = (p, date) => p.locator(`#w-cal [data-date="${date}"]`);
const picked = (p) => p.$$eval("#w-cal [aria-pressed=true]", (b) => b.map((x) => x.dataset.date));

test("the Work log is the month: today picked, days with work show their hours, a day's work beside the calendar", async () => {
  const p = await open(1280);
  assert.equal(await p.isVisible("#w-list"), false, "no list in the month");
  assert.deepEqual(await picked(p), [today]);
  assert.equal(await cell(p, today).getAttribute("aria-current"), "date");
  // The 2nd: its billed hours and entries on the day, and in its name.
  const name = await cell(p, day(2)).getAttribute("aria-label");
  assert.match(name, /\d\.\d{2} h, 2 entries$/);
  assert.match(await cell(p, day(2)).textContent(), /2 entries/);
  assert.equal(await cell(p, day(2)).locator(".strip i").count(), 1, "the overlap is one stretch");
  // Picking it: its own address, its work, its numbers.
  await cell(p, day(2)).click();
  await p.waitForFunction(() => document.querySelectorAll("#w-day-rows tr").length === 2);
  assert.equal(await p.evaluate(() => location.hash), `#work/${day(2)}`);
  assert.deepEqual(await picked(p), [day(2)]);
  assert.deepEqual(await p.$$eval("#w-day-rows tr small", (s) => s.map((x) => x.textContent).sort()), ["Alderbrook", "Fernhill"]);
  assert.match(await p.textContent("#w-day-rows"), /10:00[^–]*–\s*11:00/);
  assert.equal(await p.getByRole("button", { name: "Overlaps 1 session" }).count(), 2);
  const stats = await p.textContent("#w-day-stats");
  assert.match(stats, /Recorded\s*1\.00 h/, "the sessions ran at the same time: one hour");
  assert.match(stats, /10:00[^–]*–\s*11:00/);
  assert.doesNotMatch(stats, /Added by hand/, "none that day");
  assert.equal(await p.locator("#w-day-strip i").count(), 1);
  // Side by side on a desktop.
  const [c, d] = [await p.locator("#w-cal-box").boundingBox(), await p.locator("#w-day").boundingBox()];
  assert.ok(Math.abs(c.y - d.y) < 2 && d.x > c.x + c.width - 1, JSON.stringify({ c, d }));
  // Work added by hand: no times.
  await cell(p, day(3)).click();
  await p.waitForFunction(() => document.querySelectorAll("#w-day-rows tr").length === 1);
  assert.match(await p.textContent("#w-day-rows"), /Planning call[\s\S]*Added by hand/);
  assert.equal(await p.locator("#w-day-strip i").count(), 0);
  // Billed shows what makes it up: work added by hand is billed, never recorded.
  assert.match(await p.textContent("#w-day-stats"), /Billed\s*2\.00 h[\s\S]*Added by hand\s*2\.00 h/);
  // Back: the day before.
  await p.goBack();
  await p.waitForFunction((d) => document.querySelector("#w-cal [aria-pressed=true]")?.dataset.date === d, day(2));
  assert.equal(await p.locator("#w-day-rows tr").count(), 2);
  // A day without work: Add work there, on that date.
  await cell(p, quiet).click();
  await p.waitForFunction(() => !document.querySelector("#w-day-none").hidden);
  await p.locator("#w-day-none").getByRole("button", { name: "Add work" }).click();
  assert.equal(await p.inputValue("#a-date"), quiet);
  // The row opens the entry, and back is the same day.
  await cell(p, day(3)).click();
  await p.locator("#w-day-rows tr", { hasText: "Planning call" }).getByRole("link", { name: /^View/ }).click();
  await p.waitForFunction(() => !document.querySelector("[data-view=entry]").hidden);
  await p.goBack();
  await p.waitForFunction((d) => document.querySelector("#w-cal [aria-pressed=true]")?.dataset.date === d && document.querySelectorAll("#w-day-rows tr").length === 1, day(3));
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("a day's address opens it; the keyboard moves between days; the months go back and forth", async () => {
  const p = await open(1280, `#work/${day(3)}`);
  assert.deepEqual(await picked(p), [day(3)]);
  await cell(p, day(3)).focus();
  await p.keyboard.press("ArrowLeft");
  await p.waitForFunction((d) => document.activeElement?.dataset.date === d && location.hash === `#work/${d}`, day(2));
  const month = await p.textContent("#w-month");
  await p.getByRole("button", { name: "Previous month" }).click();
  await p.waitForFunction((m) => document.querySelector("#w-month").textContent !== m, month);
  assert.equal(await p.locator(`#w-cal [data-date="${day(2)}"]`).count(), 0);
  await p.getByRole("button", { name: "Today" }).click();
  await p.waitForFunction((d) => document.querySelector("#w-cal [aria-pressed=true]")?.dataset.date === d, today);
  assert.equal(await p.textContent("#w-month"), month);
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("on a phone the calendar fits, its days are big enough to tap, and a day's work is under it", async () => {
  for (const width of [320, 390]) {
    const p = await open(width);
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no sideways scroll at ${width}`);
    // The month's name shows, its buttons beside it on the screen.
    const nav = await p.$$eval(".mnav > *", (els) => els.map((e) => { const r = e.getBoundingClientRect(); return { id: e.id, left: r.left, right: r.right, mid: (r.top + r.bottom) / 2, width: r.width }; }));
    assert.ok(nav.every((b) => b.left >= 0 && b.right <= width && Math.abs(b.mid - nav[0].mid) < 2), `${width}: ${JSON.stringify(nav)}`);
    assert.ok(nav.find((b) => b.id === "w-month").width >= 80, `${width}: the month's name is cut`);
    const box = await cell(p, day(2)).boundingBox();
    assert.ok(box.width >= 36 && box.height >= 44, `${width}: ${JSON.stringify(box)}`);
    await cell(p, day(2)).click();
    await p.waitForFunction(() => document.querySelectorAll("#w-day-rows tr").length === 2);
    // Both at once: the page may be scrolling to the day.
    const [c, d] = await p.evaluate(() => ["w-cal-box", "w-day"].map((id) => document.getElementById(id).getBoundingClientRect().toJSON()));
    assert.ok(d.top >= c.bottom - 1, "under the calendar");
    await p.waitForFunction(() => { const r = document.querySelector("#w-day").getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0; });
    assert.deepEqual(p.errors, []);
    await p.close();
  }
});

test("List: every entry in some dates, as before; a link with dates opens it", async () => {
  const p = await open(1280);
  await p.getByRole("link", { name: "List", exact: true }).click();
  await p.waitForFunction(() => document.querySelectorAll("#w-rows tr").length === 3);
  assert.equal(await p.evaluate(() => location.hash), "#work/list");
  assert.equal(await p.isVisible("#w-cal-box"), false);
  assert.equal(await p.isVisible("#w-from"), true);
  // Back to the month.
  await p.getByRole("link", { name: "Month", exact: true }).click();
  await p.locator("#w-cal-box").waitFor({ state: "visible" });
  assert.equal(await p.evaluate(() => location.hash.startsWith("#work/2")), true);
  assert.equal(await p.isVisible("#w-list"), false);
  // The status filter applies to the month too.
  await p.selectOption("#w-status", "invoiced");
  await p.waitForFunction((d) => !/h, /.test(document.querySelector(`#w-cal [data-date="${d}"]`).getAttribute("aria-label")), day(2));
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("Analytics › Time: hours per day, each day to its work, and when in the day the work was recorded", async () => {
  const p = await open(1280, "#overview/analytics/time");
  await p.selectOption("#n-preset", "month");
  const days = p.locator("figure", { has: p.locator("figcaption", { hasText: /^Hours per day$/ }) });
  await days.waitFor();
  const hours = p.locator("figure", { has: p.locator("figcaption", { hasText: /^Time of day$/ }) });
  await hours.locator("svg.chart").waitFor();
  // The hour the two sessions ran in: one hour, not an hour and a half.
  const row = await hours.locator("tbody tr").nth(10).locator("td").allTextContents();
  assert.match(row[1], /^1\.00 h$/, row.join(" | "));
  assert.match(await hours.textContent(), /Busiest\s*10:00[^–]*–\s*11:00/);
  // A day leads to its work.
  await days.locator(`a[href="#work/${day(2)}"]`).click();
  await p.waitForFunction((d) => location.hash === `#work/${d}` && document.querySelectorAll("#w-day-rows tr").length === 2, day(2));
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("Analytics › Time over more than three months: no hours per day", async () => {
  const p = await open(1280, "#overview/analytics/time");
  await p.locator("figure", { has: p.locator("figcaption", { hasText: /^Time of day$/ }) }).locator("svg.chart").waitFor();
  assert.equal(await p.locator("figcaption", { hasText: /^Hours per day$/ }).count(), 0);
  assert.deepEqual(p.errors, []);
  await p.close();
});
