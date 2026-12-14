import assert from "node:assert/strict";
import { test } from "node:test";
import { netError } from "../lib/account.mjs";

// node's fetch puts the reason in e.cause, bun's on the error itself.
test("a failed request says why: an untrusted certificate (a VPN or proxy), or the network", () => {
  for (const e of [Object.assign(new TypeError("fetch failed"), { cause: { code: "SELF_SIGNED_CERT_IN_CHAIN" } }), Object.assign(new Error("unable to verify the first certificate"), { code: "UNABLE_TO_VERIFY_LEAF_SIGNATURE" })]) {
    const m = netError(e, "https://workstub.dev").message;
    assert.match(m, /certificate isn't trusted/);
    assert.match(m, /VPN, proxy or antivirus/);
  }
  const down = netError(Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } }), "https://workstub.dev").message;
  assert.match(down, /Couldn't reach https:\/\/workstub\.dev \(ENOTFOUND\)/);
  process.env.HTTPS_PROXY = "http://user:pw@proxy:3128";
  try { const m = netError(Object.assign(new Error("x"), { code: "ECONNREFUSED" }), "https://workstub.dev").message; assert.match(m, /HTTPS_PROXY=http:\/\/proxy:3128/); assert.ok(!m.includes("pw")); } finally { delete process.env.HTTPS_PROXY; }
});
