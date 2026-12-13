// workstub app: the app (site/app.html) on this computer, for free use without an account. Serves
// the page and the API (lib/api.mjs) on this computer's book, at 127.0.0.1 only.
// Guarded against other web pages reaching it: the API needs the random token given in the URL
// that is opened, and requests must name 127.0.0.1 as their host (no DNS rebinding).
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { api } from "./api.mjs";
import { localBook } from "./book-local.mjs";
import { recordKey } from "./keys.mjs";

const FILES = { "/app": ["app.html", "text/html; charset=utf-8"], "/app.js": ["app.js", "text/javascript; charset=utf-8"], "/site.css": ["site.css", "text/css; charset=utf-8"], "/favicon.svg": ["favicon.svg", "image/svg+xml"] };

// The page's files: from site/ next to this code, or (in the standalone binary) built in.
async function asset(name) {
  try { return readFileSync(new URL(`../site/${name}`, import.meta.url)); }
  catch { return Buffer.from((await import("./app-assets.gen.mjs")).default[name]); }
}

export function startApp({ port = 0, now } = {}) {
  const token = randomBytes(24).toString("base64url");
  const call = api(localBook(), now ? { now } : {});
  const server = createServer(async (req, res) => {
    const send = (status, body, type = "application/json") => { res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }); res.end(type === "application/json" ? JSON.stringify(body) : body); };
    try {
      const host = (req.headers.host || "").split(":")[0];
      if (host !== "127.0.0.1" && host !== "localhost") return send(403, { error: "forbidden" });
      const u = new URL(req.url, "http://127.0.0.1");
      const allowed = req.headers.authorization === `Bearer ${token}`;
      // The record key's recovery code, for Settings: only here, never on the account's API.
      if (u.pathname === "/local/recovery-code") return allowed ? send(200, { code: recordKey()?.code || null }) : send(401, { error: "open the app from: workstub app" });
      if (u.pathname.startsWith("/v1/")) {
        if (!allowed) return send(401, { error: "open the app from: workstub app" });
        const chunks = [];
        for await (const c of req) chunks.push(c);
        const raw = Buffer.concat(chunks).toString();
        let body = {};
        try { body = raw ? JSON.parse(raw) : {}; } catch { return send(400, { error: "bad JSON" }); }
        const out = await call(req.method, u.pathname, Object.fromEntries(u.searchParams), body);
        return send(out.status, out.body);
      }
      if (u.pathname === "/") { res.writeHead(302, { Location: "/app" }); return res.end(); }
      const f = FILES[u.pathname];
      if (!f) return send(404, { error: "not found" });
      return send(200, await asset(f[0]), f[1]);
    } catch (e) {
      console.error(e);
      send(500, { error: "something went wrong" });
    }
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => {
    const url = `http://127.0.0.1:${server.address().port}/app#local=${token}`;
    resolve({ url, server, token });
  }));
}
