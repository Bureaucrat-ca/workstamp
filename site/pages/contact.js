// contact.html's script (a file of its own: the site's Content-Security-Policy allows no inline scripts).
{
  const form = document.querySelector("form.contact"), status = form.querySelector(".status"), button = form.querySelector("button");
  const checks = [["email", "Enter your email address, like you@example.com, so we can reply."], ["message", "Write a message."]];
  const check = (id, text) => { const f = document.getElementById(id), ok = f.checkValidity(); f.setAttribute("aria-invalid", !ok); document.getElementById(id + "-err").textContent = ok ? "" : text; return ok; };
  for (const [id, text] of checks) document.getElementById(id).addEventListener("blur", (e) => { if (e.target.value) check(id, text); });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const bad = checks.filter(([id, text]) => !check(id, text));
    if (bad.length) return document.getElementById(bad[0][0]).focus();
    button.disabled = true;
    status.className = "status muted";
    status.textContent = "Sending…";
    try {
      const res = await fetch(form.action, { method: "POST", body: new FormData(form), headers: { Accept: "application/json" } });
      if (!res.ok) throw new Error(String(res.status));
      form.reset();
      status.className = "status sent";
      status.textContent = "Sent. We'll reply by email.";
    } catch {
      status.className = "status err";
      status.textContent = "Couldn't send. Please email support@workstub.dev instead.";
    } finally {
      button.disabled = false;
    }
  });
}
