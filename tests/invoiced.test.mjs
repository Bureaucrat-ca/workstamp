// Which invoice an entry is on (lib/invoiced.mjs): the one rule earnings, documents, the API and
// the Work log follow; and new invoices leaving out work already on another one.
import assert from "node:assert/strict";
import { test } from "node:test";
import { invoiceOf, leaveOutInvoiced } from "../lib/invoiced.mjs";

const e = (key, date, more = {}) => ({ key, date, client: "Acme", billable: true, hours: 2, ...more });
const a = e("s1|2026-12-02", "2026-12-02"), b = e("s2|2026-12-03", "2026-12-03"), c = e("m_1", "2026-12-20");

test("an entry is on the invoice that lists it; older invoices hold their client's work in their dates", () => {
  const docs = [
    { id: "d1", client: "Acme", from: "2026-12-01", to: "2026-12-07", number: "2026-0001", entries: [a.key] },
    { id: "d0", client: "Acme", from: "2026-11-01", to: "2026-11-30", number: "2026-0000" }, // before documents listed entries
    { id: "t1", client: "Acme", from: "2026-12-01", to: "2026-12-31", number: null, entries: [c.key] }, // a timesheet: no invoice
  ];
  const of = invoiceOf(docs);
  assert.equal(of(a).number, "2026-0001");
  assert.equal(of(a).id, "d1");
  assert.equal(of(b), null, "listed nowhere: in d1's dates, but d1 lists its entries");
  assert.equal(of(c), null, "only invoices count");
  assert.equal(of(e("s3|2026-11-10", "2026-11-10")).number, "2026-0000");
  assert.equal(of(e("s3|2026-11-10", "2026-11-10", { client: "Fern" })), null, "an old invoice's dates hold only its client's work");
  assert.equal(of({ ...a, billable: false }), null, "work not billed is on no invoice");
  assert.equal(of({ ...a, hours: 0 }), null, "nor work of 0 h");
});

test("made again, an invoice keeps its number and the latest one's entries count", () => {
  const docs = [
    { id: "d1", client: "Acme", from: "2026-12-01", to: "2026-12-07", number: "2026-0001", entries: [a.key, b.key] },
    { id: "d2", client: "Acme", from: "2026-12-01", to: "2026-12-07", number: "2026-0001", entries: [a.key] },
  ];
  const of = invoiceOf(docs);
  assert.equal(of(a).id, "d2");
  assert.equal(of(b), null, "left out of the corrected invoice: free again");
});

test("a new invoice leaves out work on another invoice; the same invoice made again keeps its own", () => {
  const docs = [{ id: "d1", client: "Acme", from: "2026-12-01", to: "2026-12-07", number: "2026-0001", entries: [a.key] }];
  assert.deepEqual(leaveOutInvoiced([a, b, c], docs, "2026-0002"), { list: [b, c], alreadyInvoiced: 1 });
  assert.deepEqual(leaveOutInvoiced([a, b, c], docs, undefined), { list: [b, c], alreadyInvoiced: 1 }, "not numbered yet: a new invoice");
  assert.deepEqual(leaveOutInvoiced([a, b, c], docs, "2026-0001"), { list: [a, b, c], alreadyInvoiced: 0 });
});
