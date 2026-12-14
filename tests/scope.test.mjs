// Each computer keeps only its own clients' data (lib/scope.mjs, decided 2026-12-14): which
// clients are its own, what it keeps of the account's settings, and what it sends back so the
// account keeps every other client's data.
import assert from "node:assert/strict";
import { test } from "node:test";
import { heldOf, keepOnly, mergeHeld, scopeOf } from "../lib/scope.mjs";
import { onlyClients } from "../lib/earnings.mjs";

const AT = "2026-12-01T00:00:00.000Z";
const ME = "dev-aaaaaaaa", THEM = "dev-bbbbbbbb";
const own = [{ id: "claude-code-a1", place: "aaaaaaaaaaaaaaaa" }, { id: "claude-code-a2", place: "cccccccccccccccc" }];

test("its own clients: its sessions' (own choice, folder rule, its answer, an invoice), its answer, its folders' rules", () => {
  const assignments = {
    "claude-code-a1": { client: "Alder", at: AT },
    "claude-code-b1": { client: "Birch", at: AT },
    "folder-cccccccccccccccc": { client: "Cedar", place: "cccccccccccccccc", at: AT },
    "folder-dddddddddddddddd": { client: "Dogwood", place: "dddddddddddddddd", at: AT },
  };
  assert.deepEqual([...scopeOf({ own, assignments, computers: { [ME]: { client: "Elm", at: AT }, [THEM]: { client: "Birch", at: AT } }, device: ME })].sort(), ["Alder", "Cedar", "Elm"]);
  // Several: only the clients its sessions are actually for.
  assert.deepEqual([...scopeOf({ own, assignments: { "claude-code-a1": { client: "Alder", at: AT } }, computers: { [ME]: { several: true, at: AT } }, device: ME })], ["Alder"]);
  // A session on an invoice is its invoice's client.
  const documents = [{ id: "d1", client: "Fir", number: "INV-1", entries: ["claude-code-a2|2026-12-01"] }];
  assert.deepEqual([...scopeOf({ own: [own[1]], assignments: {}, computers: {}, device: ME, documents })], ["Fir"]);
  // No sessions, no answer: no clients. Not client work is no client's.
  assert.equal(scopeOf({ own: [], assignments, computers: {}, device: ME }).size, 0);
  assert.equal(scopeOf({ own, assignments: {}, computers: { [ME]: { client: null, at: AT } }, device: ME }).size, 0);
});

test("it keeps only its clients' clients, manual entries, changes and choices, and only its own computer's answer", () => {
  const config = {
    clients: { Alder: { rate: 100 }, Birch: { rate: 200 } },
    manual: { m_aaaaaa: { key: "m_aaaaaa", client: "Alder", date: "2026-12-01", hours: 1 }, m_bbbbbb: { key: "m_bbbbbb", client: "Birch", date: "2026-12-01", hours: 2 } },
    adjustments: { "claude-code-a1|2026-12-01": { hours: 1 }, "claude-code-b1|2026-12-01": { hours: 2 }, "claude-code-x1|2026-12-01": { hours: 3 } },
    assignments: {
      "claude-code-a1": { client: "Alder", at: AT }, "claude-code-a2": { client: null, at: AT },
      "claude-code-b1": { client: "Birch", at: AT }, "claude-code-x1": { client: "Alder", at: AT }, "claude-code-y1": { client: null, at: AT },
      "folder-aaaaaaaaaaaaaaaa": { client: null, place: "aaaaaaaaaaaaaaaa", at: AT }, "folder-dddddddddddddddd": { client: "Birch", place: "dddddddddddddddd", at: AT },
    },
    computers: { [ME]: { client: "Alder", at: AT }, [THEM]: { client: "Birch", at: AT } },
  };
  const kept = keepOnly(config, new Set(["Alder"]), { own, device: ME });
  assert.deepEqual(Object.keys(kept.clients), ["Alder"]);
  assert.deepEqual(Object.keys(kept.manual), ["m_aaaaaa"]);
  assert.deepEqual(Object.keys(kept.adjustments).sort(), ["claude-code-a1|2026-12-01", "claude-code-x1|2026-12-01"]);
  assert.deepEqual(Object.keys(kept.assignments).sort(), ["claude-code-a1", "claude-code-a2", "claude-code-x1", "folder-aaaaaaaaaaaaaaaa"]);
  assert.deepEqual(Object.keys(kept.computers), [ME]);
  assert.ok(!JSON.stringify(kept).includes("Birch"), "nothing of Birch's");
});

test("what it sends: its copy decides what it held; the account keeps everything else; new items are added", () => {
  const account = { Alder: { rate: 100 }, Birch: { rate: 200 }, Gone: { rate: 1 } };
  // Held Alder and Gone: Alder changed here, Gone removed here. Birch it never held stays as the
  // account has it, even though this computer has a copy of its own (added here by name).
  const mine = { Alder: { rate: 150 }, Birch: { opened: AT }, New: { opened: AT } };
  assert.deepEqual(mergeHeld(account, mine, ["Alder", "Gone"]), { Alder: { rate: 150 }, Birch: { rate: 200 }, New: { opened: AT } });
  // Nothing held (a computer with no clients): nothing of the account's changes.
  assert.deepEqual(mergeHeld(account, {}, []), account);
  // No account copy yet: what it has.
  assert.deepEqual(mergeHeld(undefined, mine, []), mine);
  // Names like Object's own properties are names like any other.
  assert.deepEqual(mergeHeld({ constructor: { rate: 1 } }, {}, []), { constructor: { rate: 1 } });
  assert.deepEqual(heldOf({ clients: { Alder: {} }, manual: { m_aaaaaa: {} } }), { clients: ["Alder"], manual: ["m_aaaaaa"], adjustments: [] });
});

test("the status line's figures: only its clients, totals counted again from them", () => {
  const c = (client, currency, today, cycle, unbilled) => ({ client, currency, rate: 100, status: "ready", today: { recorded: today, billable: today, amount: today * 100 }, cycle: { recorded: cycle, billable: cycle, manual: 0, unbilled: { hours: unbilled, amount: unbilled * 100 }, invoiced: { count: 0, amount: 0 } } });
  const e = { today: "2026-12-14", period: "current", hidden: false, clients: [c("Alder", "CAD", 1, 10, 5), c("Birch", "CAD", 2, 20, 10), c("Cedar", "USD", 3, 30, 15)], totals: [], days: [{ date: "2026-12-14", recorded: 6, manual: 0 }], unassigned: { today: 0.5, sessions: 1 } };
  const only = onlyClients(e, new Set(["Alder", "Cedar"]));
  assert.deepEqual(only.clients.map((x) => x.client), ["Alder", "Cedar"]);
  assert.deepEqual(only.totals.map((t) => [t.currency, t.today.billable, t.cycle.billable, t.cycle.unbilled]), [["CAD", 1, 10, 500], ["USD", 3, 30, 1500]]);
  assert.equal(only.days, undefined, "no days summed over other clients");
  assert.deepEqual(only.unassigned, e.unassigned);
});
