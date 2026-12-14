// A free account's home: Professional on offer, how to connect a computer, and previews of a
// client's documents (POST /v1/documents, preview: "files": PDFs marked PREVIEW, no proof or
// number, nothing kept), free for every account.
import { $, call, clients, monthStart, monthEnd, showErr, say, download } from "/ws/core.js";

$("p-from").value = monthStart; $("p-to").value = monthEnd;
export function show() {
  $("p-none").hidden = clients.length > 0;
  $("p-go").disabled = !clients.length;
}
$("p-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  showErr($("p-err")); say($("p-status"));
  $("p-go").disabled = true;
  try {
    const { files } = await call("POST", "/v1/documents", { client: $("p-client").value, from: $("p-from").value, to: $("p-to").value, preview: "files" });
    files.forEach(download);
    say($("p-status"), `Downloaded ${files.map((f) => f.name).join(", ")}`);
  } catch (e) { showErr($("p-err"), e); }
  $("p-go").disabled = false;
});
