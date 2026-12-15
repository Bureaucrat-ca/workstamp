// The app's code is never kept by the browser: a phone that kept an old copy showed a client form
// without a feature that was live for an hour. Every load gets what is deployed.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const { headers } = JSON.parse(readFileSync(new URL("../site/vercel.json", import.meta.url)));
const cacheFor = (path) => headers.filter((h) => new RegExp(`^${h.source}$`).test(path)).flatMap((h) => h.headers).filter((x) => x.key === "Cache-Control").map((x) => x.value);

test("the app and its modules are sent with no-store", () => {
  for (const p of ["/app", "/app.js", "/theme.js", "/ws/clients.js", "/ws/docs.js", "/pages/account.js"]) assert.deepEqual(cacheFor(p), ["no-store"], p);
  assert.deepEqual(cacheFor("/samples/invoice.pdf"), [], "files that don't change keep the default");
});
