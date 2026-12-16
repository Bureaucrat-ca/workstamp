// Who a session is for (lib/book.mjs): an explicit choice for the session, else a folder rule the
// user made, else the answer of the computer that recorded it, else unassigned (asked).
import assert from "node:assert/strict";
import { test } from "node:test";
import { assign, clientFor, folderRule, learned, mergeAssignments, parseComputer, setComputer, withClients } from "../lib/book.mjs";

const at = "2026-12-14T10:00:00.000Z", later = "2026-12-14T11:00:00.000Z";
const P = "aaaaaaaaaaaaaaaa", Q = "bbbbbbbbbbbbbbbb";
const who = (r) => [r.client, r.clientHow];

test("explicit session > folder rule > computer answer > ask", () => {
  const computers = { mac: { client: "Northwind", at } };
  let a = {};
  assert.deepEqual(who(clientFor("s1", P, a, learned(a), undefined)), [null, null], "no answer: asked");
  assert.deepEqual(who(clientFor("s1", P, a, learned(a), computers.mac)), ["Northwind", "computer"]);
  a = folderRule(a, P, "Acme", at);
  assert.deepEqual(who(clientFor("s1", P, a, learned(a), computers.mac)), ["Acme", "auto"], "the folder rule wins over the computer");
  assert.deepEqual(who(clientFor("s2", Q, a, learned(a), computers.mac)), ["Northwind", "computer"], "only in that folder");
  a = assign(a, "s1", undefined, "Beta", at);
  assert.deepEqual(who(clientFor("s1", P, a, learned(a), computers.mac)), ["Beta", "you"], "the session's own choice wins");
  assert.deepEqual(who(clientFor("s3", P, a, learned(a), computers.mac)), ["Acme", "auto"], "a session choice makes no folder rule");
  assert.deepEqual(who(clientFor("s4", undefined, a, learned(a), computers.mac)), ["Northwind", "computer"], "a session with no folder");
});

test("not client work and several", () => {
  const none = setComputer({}, "pc", parseComputer(false), at).pc;
  assert.deepEqual(who(clientFor("s", P, {}, new Map(), none)), [false, "computer"]);
  const several = setComputer({}, "pc", parseComputer("several"), at).pc;
  assert.deepEqual(who(clientFor("s", P, {}, new Map(), several)), [null, null], "several: each session is asked");
  const cleared = setComputer({}, "pc", parseComputer(null), at).pc;
  assert.deepEqual(who(clientFor("s", P, {}, new Map(), cleared)), [null, null]);
  assert.throws(() => parseComputer("a/b"));
});

test("folder rules: existing ones keep working; a rule made by the user decides its folder; clearing it ends it", () => {
  // Older versions remembered the folder with each choice: those rules stay.
  let a = { old1: { client: "Acme", place: P, at } };
  assert.deepEqual([...learned(a)], [[P, "Acme"]]);
  a = { ...a, old2: { client: "Beta", place: P, at } };
  assert.deepEqual([...learned(a)], [], "different choices in one folder: no rule");
  a = folderRule(a, P, "Beta", later);
  assert.deepEqual([...learned(a)], [[P, "Beta"]], "a rule the user made settles it");
  a = folderRule(a, P, null, later);
  assert.deepEqual([...learned(a)], [[P, false]], "not client work");
  a = folderRule(a, P, undefined, later);
  assert.deepEqual([...learned(a)], [], "cleared: no rule, old choices included");
});

test("entries resolve by the computer that recorded them; two computers, two answers", () => {
  const computers = { mac: { client: "Northwind", at }, pc: { several: true, at } };
  const e = (session, device, place = P) => ({ kind: "recorded", session, device, place });
  const out = withClients([e("m1", "mac"), e("p1", "pc"), e("x1", "other")], { p2: { client: "Acme", at } }, computers);
  assert.deepEqual(out.map(who), [["Northwind", "computer"], [null, null], [null, null]]);
  const legacy = withClients([{ kind: "recorded", session: "old", device: "mac", client: "Northwind" }], {}, computers);
  assert.deepEqual(who(legacy[0]), ["Northwind", "you"], "a client an older version synced with the entry stays");
});

test("changing a computer's answer moves only its unpinned sessions", () => {
  let computers = setComputer({}, "mac", parseComputer("Northwind"), at);
  const a = assign({}, "pinned", undefined, "Acme", at);
  const list = [{ kind: "recorded", session: "pinned", device: "mac" }, { kind: "recorded", session: "free", device: "mac" }, { kind: "recorded", session: "pc1", device: "pc" }];
  assert.deepEqual(withClients(list, a, computers).map((x) => x.client), ["Acme", "Northwind", null]);
  computers = setComputer(computers, "mac", parseComputer("Beta"), later);
  assert.deepEqual(withClients(list, a, computers).map((x) => x.client), ["Acme", "Beta", null]);
  // Answers merge between computers like choices: per computer, the newest wins.
  const merged = mergeAssignments({ mac: { client: "Northwind", at }, pc: { several: true, at } }, { mac: { client: "Beta", at: later } });
  assert.deepEqual(merged, { mac: { client: "Beta", at: later }, pc: { several: true, at } });
});

test("an imported part of a session (lib/import.mjs) is for the session's client", () => {
  const a = assign({}, "claude-code-s9", undefined, "Northwind", "2026-12-15T00:00:00Z");
  assert.equal(clientFor("claude-code-s9.import-2", null, a).client, "Northwind");
  assert.equal(clientFor("claude-code-s9x.import-2", null, a).client, null);
});
