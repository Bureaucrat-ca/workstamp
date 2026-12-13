// The book on this computer (free app, and Professional before sync): files in ~/.workstamp and
// the sessions the plugin recorded. Every session is an entry; who it is for is resolved from
// your choices (lib/book.mjs: withClients).
import { adjustments, assignments, clients, documents, manual, profile, saveAdjustments, saveAssignments, saveClients, saveDocuments, saveManual, saveProfile, summaryOf } from "./clients.mjs";
import { sessions } from "./sessions.mjs";
import { dayEntries } from "./deliver.mjs";

export function localBook() {
  return {
    async read() {
      return { settings: profile(), clients: clients(), edits: adjustments(), manual: manual(), assignments: assignments(), documents: documents() };
    },
    async write(changes) {
      if (changes.settings) saveProfile(changes.settings);
      if (changes.clients) saveClients(changes.clients);
      if (changes.edits) saveAdjustments(changes.edits);
      if (changes.manual) saveManual(changes.manual);
      if (changes.assignments) saveAssignments(changes.assignments);
      if (changes.documents) saveDocuments(changes.documents);
    },
    async recorded(from, to) {
      return sessions().filter((s) => s.chain.ok).flatMap((s) => dayEntries(s, summaryOf(s)).filter((e) => e.date >= from && e.date <= to));
    },
  };
}
