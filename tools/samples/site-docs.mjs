// The homepage's sample documents (site/samples): Sam Rivera's November 2026 for Acme Systems, the
// demo workspace's month (tests/demo/dataset.mjs), made the way the account makes them: seeded into
// a fake server on Professional, its clock on December 1, then POST /v1/documents with
// preview: "files", which gives exactly the files Make gives, less the proof (a proof signed by the
// fake server's key would not check at /verify). Everyone and everything in them is made up: the
// contractor, the client, the addresses, the tax number and the payment details.
// Usage: WORKSTUB_DEV=1 sh scripts/with-tmp.sh node tools/samples/site-docs.mjs [outdir]
//        (then tools/samples/site-previews.sh)
import { writeFileSync } from "node:fs";
import { accountApi, startServer, user } from "../../tests/blackbox/harness.mjs";
import { seedDemo } from "../../tests/demo/seed.mjs";
const out = process.argv[2] || new URL("../../site/samples", import.meta.url).pathname;
const server = await startServer(), u = user(server);
try {
  await seedDemo(server, u, { month: "2026-11" });
  const api = accountApi(server, u), ok = async (...a) => { const r = await api(...a); if (r.status !== 200) throw new Error(`${a[0]} ${a[1]}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  await ok("PATCH", "/v1/settings", { name: "Sam Rivera", email: "sam@rivera.example", address: "12 Harbour Street, Suite 4\nHamilton ON L8L 1A1", currency: "CAD", paymentTermsDays: 30,
    taxIds: [{ name: "GST/HST", number: "812345678 RT0001" }], taxes: [{ name: "HST", rate: 13 }],
    notes: "Payment by Interac e-Transfer to sam@rivera.example, or by cheque to Sam Rivera. Thank you!" });
  await ok("PUT", "/v1/clients/" + encodeURIComponent("Acme Systems"), { legalName: "Acme Systems Inc.", contact: "Jordan Price", address: "400 King Street West\nToronto ON M5V 1K4" });
  await server.advance(Date.parse("2026-12-01T08:00:00-05:00") - server.now().getTime());
  const made = await ok("POST", "/v1/documents", { client: "Acme Systems", from: "2026-11-01", to: "2026-11-30", preview: "files" });
  for (const f of made.files) {
    const name = f.name.endsWith(".pdf") ? "invoice.pdf" : f.name.endsWith(".xlsx") ? "timesheet.xlsx" : null;
    if (name) writeFileSync(`${out}/${name}`, Buffer.from(f.data, "base64"));
  }
  console.log(`${made.hours} h, subtotal ${made.subtotal}, total ${made.total} ${made.currency}; ${made.files.map((f) => f.name).join(", ")}`);
} finally { server.stop(); }
