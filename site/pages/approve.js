// approve.html's script (a file of its own: the site's Content-Security-Policy allows no inline scripts).
{
  // The client's link to approve documents: the token is in the address's fragment (or ?t=), which
  // browsers never send to a server; this page sends it in a POST body only.
  const $ = (id) => document.getElementById(id);
  const token = location.hash.slice(1) || new URLSearchParams(location.search).get("t") || "";
  let text = {};
  async function api(body) {
    const res = await fetch("/api/approval", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, ...body }) });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || "Something went wrong.");
    return out;
  }
  const fail = (e) => { $("err").textContent = e.message; };
  function render(v) {
    text = v.text;
    document.documentElement.lang = v.locale.split("-")[0];
    document.title = `${text.title} · Workstub`;
    $("title").textContent = text.title;
    $("intro").textContent = text.intro;
    for (const [id, k] of [["l-from", "from"], ["l-client", "client"], ["l-docs", "documents"], ["l-hours", "hours"], ["l-amount", "amount"], ["l-by", "by"], ["b-approve", "approve"], ["note", "note"], ["b-ask", "question"], ["l-message", "message"], ["b-send", "send"]]) $(id).textContent = text[k];
    $("from").textContent = v.from;
    $("client").textContent = v.client;
    $("docs").replaceChildren(...v.docs.map((d) => Object.assign(document.createElement("li"), { textContent: `${d.name}, ${d.period}` })));
    for (const k of ["hours", "amount"]) { $(k).textContent = v[k] || ""; $(k).hidden = $(`l-${k}`).hidden = !v[k]; }
    $("approve").hidden = !!v.approved;
    if (v.approved) $("done").textContent = v.approved.text;
    if (v.asked) { $("ask").hidden = true; $("done").textContent = text.asked; }
    $("doc").hidden = false;
  }
  $("approve").addEventListener("submit", (e) => { e.preventDefault(); $("err").textContent = ""; api({ action: "approve", by: $("by").value }).then(render, fail); });
  $("b-ask").addEventListener("click", () => { $("ask").hidden = false; $("message").focus(); });
  $("ask").addEventListener("submit", (e) => { e.preventDefault(); $("err").textContent = ""; api({ action: "question", message: $("message").value }).then(render, fail); });
  api({}).then(render, fail);
}
