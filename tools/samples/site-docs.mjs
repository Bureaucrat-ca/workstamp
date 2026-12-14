// The homepage's sample documents (site/samples): Maya Lindqvist's November 2026 for Alderbrook,
// the same work as the demo (tools/samples/dataset.sh), made by the server's code (lib/paperwork.mjs).
// Usage: node tools/samples/site-docs.mjs <outdir>   (then tools/samples/site-previews.sh)
process.env.TZ = "America/Toronto";
import { writeFileSync } from "node:fs";
import { makeDoc, summaryMail } from "../../lib/paperwork.mjs";
const out = process.argv[2] || new URL("../../site/samples", import.meta.url).pathname;
// [day, start, recorded minutes, billed hours, short id, files, summary]
const work = [
  [2, "14:00", 104, 1.75, "s_cca514", 2, "Fixed cart totals rounding wrong for items sold by weight"],
  [3, "10:30", 76, 1.25, "s_700e39", 2, "Added a CSV export of daily orders for the bookkeeper"],
  [5, "13:10", 92, 1.5, "s_e99f56", 2, "Product pages load about twice as fast on phones"],
  [9, "09:00", 133, 2.25, "s_e89746", 3, "Stock levels sync from the warehouse every 15 minutes"],
  [10, "16:20", 46, 0.75, "s_9e4b6d", 1, "Tidied the README after the export change", false],
  [12, "11:00", 61, 1, "s_4bbf47", 2, "Customers can choose a pickup time at checkout"],
  [17, "14:40", 88, 1.5, "s_ec14e2", 2, "Partial refunds no longer refund the shipping twice"],
  [19, "10:00", 119, 2, "s_7b597a", 2, "Gift cards can be used together with discount codes"],
  [24, "15:00", 58, 1, "s_24e56b", 1, "Fixed order emails showing the wrong store hours"],
];
const day = (d) => `2026-11-${String(d).padStart(2, "0")}`;
const list = work.map(([d, hm, min, hours, short, files, text, billable = true], i) => {
  const start = new Date(`${day(d)}T${hm}:00`);
  return { key: `s${i}|${day(d)}`, kind: "recorded", date: day(d), start: start.toISOString(), end: new Date(start.getTime() + min * 6e4).toISOString(), session: `claude-code-${short}`, short, agent: "claude-code",
    recorded: Math.round((min / 60) * 100) / 100, hours, description: text, billable, edited: billable ? [] : ["billable"], files, head: "0".repeat(64) };
});
list.push({ key: "m_holiday", kind: "manual", date: day(20), start: `${day(20)}T00:00:00`, recorded: null, hours: 1, description: "Planning call for the holiday sale", billable: true, edited: [] });
list.sort((a, b) => a.date.localeCompare(b.date));
const period = { from: new Date("2026-11-01T00:00:00").toISOString(), until: new Date("2026-12-01T00:00:00").toISOString(), first: "2026-11-01", last: "2026-11-30" };
const me = { from: "Maya Lindqvist", email: "maya@lindqvist.example", address: "12 Harbour Street, Suite 4\nHamilton ON L8L 1A1", currency: "CAD", dueDays: 30,
  taxIds: [{ name: "GST/HST", number: "812345678 RT0001" }], taxes: [{ name: "HST", rate: 13 }],
  notes: "Payment by Interac e-Transfer to maya@lindqvist.example, or by cheque to Maya Lindqvist. Thank you!" };
const c = { rate: 120, email: "billing@alderbrook.example", contact: "Jordan Price", address: "Alderbrook Market Ltd.\n400 King Street West\nToronto ON M5V 1K4" };
const now = new Date("2026-12-01T08:00:00");
const made = (doc) => makeDoc({ name: "Alderbrook", c, me: { ...me }, contractor: { name: me.from }, doc, period, list, number: "2026-0001", now });
const make = (doc) => made(doc).files[0][1];
writeFileSync(`${out}/invoice.pdf`, make("invoice"));
// The delivery email, for the homepage's sample.
const mail = summaryMail({ name: "Alderbrook", c, me, period, list, invoice: made("invoice").invoice });
console.log(`Subject: ${mail.subject}\n\n${mail.text}`);
writeFileSync(`${out}/work-report.pdf`, make("report"));
writeFileSync(`${out}/timesheet.xlsx`, make("timesheet"));
