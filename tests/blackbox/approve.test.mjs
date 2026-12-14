// Client sign-off: documents emailed to a client carry a link where the client approves them or
// asks a question. The contractor is told by email; the approval is signed, kept on the account and
// shown with the documents.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { accountApi, closeBrowser, page, sessionOf, signIn, startPlan, siteSessionOf, startServer, user } from "./harness.mjs";

let server;
before(async () => { server = await startServer(); });
after(async () => { server.stop(); await closeBrowser(); });

const HOUR = 3600e3, DAY = 24 * HOUR;
const sent = async (to) => (await server.fake("/fake/sent?to=" + encodeURIComponent(to))).json();
const lastMail = async (to) => (await server.fake("/fake/mail?to=" + encodeURIComponent(to))).json();
const sha = (b) => createHash("sha256").update(b).digest("hex");
const payload = (token) => JSON.parse(Buffer.from(token.split(".")[0], "base64url").toString());
const linkIn = (text) => /(https?:\/\/\S+\/approve#(\S+))/.exec(text);

async function contractor(email, client, extra = {}) {
  const u = user(server);
  u.record({ id: "a1", cwd: u.work(client), start: server.now().getTime() - 3 * HOUR, minutes: 90, files: ["a.ts"] });
  u.ws("assign", "latest", client);
  await signIn(server, u, email);
  const api = accountApi(server, u);
  assert.equal((await api("PATCH", "/v1/settings", { name: "Lena Ortiz" })).status, 200);
  assert.equal((await api("PUT", `/v1/clients/${client}`, { rate: 100, email: `billing@${client}.test`, ...extra })).status, 200);
  await startPlan(server, u);
  const plan = () => sessionOf(u);
  // Documents made and sent to the client through the account's API, as the agent does.
  const send = async (make) => {
    const day = server.now().toLocaleDateString("en-CA"), month = day.slice(0, 8) + "01";
    const r = await api("POST", "/v1/documents", { client, from: month, to: day, make: [make], send: "client" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body;
  };
  return { u, plan, send };
}

test("a client approves an invoice on the link in its email; the contractor is told, and the approval is stamped and shown", async () => {
  const { u, plan, send } = await contractor("lena@example.com", "northwind");
  const made = await send("invoice");
  const letter = (await lastMail("billing@northwind.test")).text;
  const link = linkIn(letter);
  assert.ok(link, letter);
  assert.match(letter, /Review and approve: /);
  assert.ok(link[1].startsWith(server.url + "/approve#"), "the token is in the fragment, never sent in a request line");

  // The token names the account by a hash, the document, and the files sent, by their sha256.
  const p0 = payload(link[2]);
  assert.equal(p0.kind, "approve");
  assert.ok(!link[2].includes("lena") && !JSON.stringify(p0).includes("@"), "no email address in the token");
  const pdf = made.files.find((f) => f.name.endsWith(".pdf"));
  assert.deepEqual(p0.files, [sha(Buffer.from(pdf.data, "base64"))]);
  assert.ok(p0.exp - Date.now() > 110 * DAY && p0.exp - Date.now() < 130 * DAY + server.offset());

  const p = await page({ width: 390 });
  await p.goto(link[1]);
  await p.waitForSelector("#doc:visible");
  const shown = await p.textContent("main");
  for (const w of ["Lena Ortiz", "northwind", "Invoice", p0.docs[0].number, "1.50 hours", "$150.00"]) assert.ok(shown.includes(w), `${w} in\n${shown}`);
  await p.fill("#by", "Pat Kim");
  await p.getByRole("button", { name: "Approve" }).click();
  await p.waitForSelector("#done:has-text('Approved on')");
  assert.match(await p.textContent("#done"), /Pat Kim/);
  await p.reload();
  await p.waitForSelector("#done:has-text('Approved on')");
  assert.equal(await p.getByRole("button", { name: "Approve" }).isVisible(), false, "already approved");
  assert.deepEqual(p.errors, []);
  await p.close();

  const told = (await sent("lena@example.com")).filter((m) => /approved/.test(m.subject));
  assert.equal(told.length, 1);
  assert.equal(told[0].subject, `northwind approved the invoice ${p0.docs[0].number}`);

  // Approving twice changes nothing and tells no one again.
  const again = await server.api("POST", "/api/approval", { token: link[2], action: "approve", by: "Someone else" });
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.equal(again.body.approved.by, "Pat Kim");
  assert.equal((await sent("lena@example.com")).filter((m) => /approved/.test(m.subject)).length, 1);

  // The documents list shows it: the API, the command, and the receipt Workstub signed.
  const [doc] = (await server.api("GET", "/v1/documents", null, plan())).body.documents;
  assert.equal(doc.approved.by, "Pat Kim");
  assert.match(doc.approved.at, /^\d{4}-\d\d-\d\dT/);
  const receipt = payload(doc.approved.receipt);
  assert.equal(receipt.kind, "approval");
  assert.deepEqual(receipt.files, p0.files);

  // Your data lists the approval with its receipt; deleting the account removes it.
  const session = await siteSessionOf(server, u, { fresh: true });
  const exported = (await server.api("GET", "/api/account/export", null, session)).body;
  assert.deepEqual(exported.approvals.map((x) => [x.document, x.receipt]), [[doc.id, doc.approved.receipt]]);
  assert.ok("timestamp" in exported.approvals[0]);
  const h = sha("lena@example.com");
  assert.ok(Object.keys(await (await server.fake("/fake/store")).json()).includes(`approval#${h}#${doc.id}`));
  assert.equal((await server.api("POST", "/api/account/delete", { confirm: "lena@example.com" }, session)).status, 200);
  assert.ok(!Object.keys(await (await server.fake("/fake/store")).json()).some((k) => k.includes(h) && !/^(rate|deleted)#/.test(k)));
  assert.equal((await server.api("POST", "/api/approval", { token: link[2] })).status, 400, "the documents are gone with the account");

  // A changed token is refused; so is one past its time.
  const [body, sig] = link[2].split(".");
  const forged = Buffer.from(JSON.stringify({ ...p0, files: ["0".repeat(64)] })).toString("base64url") + "." + sig;
  assert.equal((await server.api("POST", "/api/approval", { token: forged })).status, 400);
  assert.equal((await server.api("POST", "/api/approval", { token: body + ".x" })).status, 400);
});

test("a client asks a question instead: the contractor gets it, replies go to the client", async () => {
  const { send } = await contractor("sam@example.com", "acme");
  await send("timesheet");
  const link = linkIn((await lastMail("billing@acme.test")).text);
  const p = await page();
  await p.goto(link[1]);
  await p.getByRole("button", { name: "Ask a question" }).click();
  await p.fill("#message", "Why 1.5 hours on the 3rd?");
  await p.getByRole("button", { name: "Send" }).click();
  await p.waitForSelector("#done:has-text('sent')");
  assert.deepEqual(p.errors, []);
  await p.close();
  const q = (await sent("sam@example.com")).find((m) => /question/i.test(m.subject));
  assert.ok(q, JSON.stringify(await sent("sam@example.com")));
  assert.equal(q.replyTo, "billing@acme.test");
  assert.match((await lastMail("sam@example.com")).text, /Why 1\.5 hours on the 3rd\?/);

  // Questions and checks on one link are limited.
  let last;
  for (let i = 0; i < 40; i++) { last = await server.api("POST", "/api/approval", { token: link[2], action: "question", message: "again" }); if (last.status !== 200) break; }
  assert.equal(last.status, 429);
});

test("the page and the email are in the client's language, and the link lapses after 120 days", async () => {
  const { send } = await contractor("nora@example.com", "boreal", { locale: "fr-CA" });
  await send("invoice");
  const letter = (await lastMail("billing@boreal.test")).text;
  assert.match(letter, /Vérifier et approuver : /);
  const link = linkIn(letter);
  const p = await page();
  await p.goto(link[1]);
  await p.waitForSelector("#doc:visible");
  assert.equal(await p.getByRole("button", { name: "Approuver" }).count(), 1);
  assert.match(await p.textContent("main"), /Facture/);
  assert.equal(await p.getAttribute("html", "lang"), "fr");
  await server.advance(121 * DAY);
  await p.reload();
  await p.waitForSelector("#err:has-text('expiré')");
  assert.equal(await p.getByRole("button", { name: "Approuver" }).isVisible(), false);
  await p.close();
});
