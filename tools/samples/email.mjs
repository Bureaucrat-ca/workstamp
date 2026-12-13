// Prints the real delivery emails (to you, and the client's copy) for the sample dataset.
import { letter, clientSubject } from "/home/nprimeau/projects/workstub/lib/paperwork.mjs";
const period = { from: "2026-11-01T05:00:00.000Z", until: "2026-12-01T05:00:00.000Z" };
const items = ["timesheet", "report", "invoice"].map((doc) => ({ doc, period }));
const c = { email: "billing@alderbrook.example", contact: "Jordan Price", sendToClient: true };
const me = { from: "Maya Lindqvist" };
console.log(JSON.stringify({
  me: letter({ name: "Alderbrook", c, me, items, forClient: false }),
  clientSubject: clientSubject({ c, me, items }),
  client: letter({ name: "Alderbrook", c, me, items, forClient: true, approve: "https://workstub.dev/approve#…" }),
}, null, 2));
