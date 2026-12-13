// The book on this computer (free app, and Professional before sync): files in ~/.workstamp and
// the sessions the plugin recorded. Only sessions in a client's folder are entries.
import { adjustments, clientOf, clients, documents, manual, profile, saveAdjustments, saveClients, saveDocuments, saveManual, saveProfile, summaryOf } from "./clients.mjs";
import { sessions } from "./sessions.mjs";
import { dayEntries } from "./deliver.mjs";

export function localBook() {
  return {
    async read() {
      return { settings: profile(), clients: clients(), edits: adjustments(), manual: manual(), documents: documents() };
    },
    async write(changes) {
      if (changes.settings) saveProfile(changes.settings);
      if (changes.clients) saveClients(changes.clients);
      if (changes.edits) saveAdjustments(changes.edits);
      if (changes.manual) saveManual(changes.manual);
      if (changes.documents) saveDocuments(changes.documents);
    },
    async recorded(from, to) {
      const all = clients();
      return sessions().filter((s) => s.chain.ok).flatMap((s) => {
        const client = clientOf(s.cwd, all);
        return client ? dayEntries(s, summaryOf(s)).filter((e) => e.date >= from && e.date <= to).map((e) => ({ ...e, client })) : [];
      });
    },
  };
}
