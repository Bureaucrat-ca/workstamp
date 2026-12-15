// The book on this computer (the CLI without an account): files in the Workstub folder (lib/home.mjs) and
// the sessions the plugin recorded. Every session is an entry; who it is for is resolved from
// your choices (lib/book.mjs: withClients).
import { adjustments, assignments, clients, computers, documents, manual, profile, saveAdjustments, saveAssignments, saveClients, saveComputers, saveDocuments, saveManual, saveProfile, daySummaryOf } from "./clients.mjs";
import { deviceId } from "./keys.mjs";
import { sessions } from "./sessions.mjs";
import { dayEntries } from "./deliver.mjs";

export function localBook() {
  return {
    async read() {
      return { settings: profile(), clients: clients(), edits: adjustments(), manual: manual(), assignments: assignments(), computers: computers(), documents: documents() };
    },
    async write(changes) {
      if (changes.settings) saveProfile(changes.settings);
      if (changes.clients) saveClients(changes.clients);
      if (changes.edits) saveAdjustments(changes.edits);
      if (changes.manual) saveManual(changes.manual);
      if (changes.assignments) saveAssignments(changes.assignments);
      if (changes.computers) saveComputers(changes.computers);
      if (changes.documents) saveDocuments(changes.documents);
    },
    async recorded(from, to) {
      // A session's record is filed under the month it started; one from the month before can run into this one.
      const d = new Date(`${from.slice(0, 7)}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 1);
      // Every session here was recorded by this computer.
      const device = deviceId() ?? undefined;
      return sessions({ fromMonth: d.toISOString().slice(0, 7) }).filter((s) => s.chain.ok).flatMap((s) => dayEntries(s, daySummaryOf(s)).filter((e) => e.date >= from && e.date <= to).map((e) => (device ? { ...e, device } : e)));
    },
  };
}
