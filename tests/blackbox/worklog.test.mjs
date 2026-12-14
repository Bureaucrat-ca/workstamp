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
  await p.locator("#w-rows tr", { hasText: "Alderbrook" }).filter({ has: p.getByRole("button", { name: /^Overlaps/ }) }).getByRole("link", { name: /^Edit/ }).click();
  await p.waitForFunction(() => !document.querySelector("[data-view=entry]").hidden && document.querySelector("#e-facts").textContent);
  const facts = await p.textContent("#e-facts");
  assert.match(facts, /Overlaps1 session/);
  assert.doesNotMatch(facts, /\b[0-9a-f]{6,}\b|s_[0-9a-f]/, "no session ids");
  assert.equal(p.errors.length, 0, p.errors.join("\n"));
  await p.close();
});
