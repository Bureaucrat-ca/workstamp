// fetch, and once more with the certificate authorities this computer trusts when a VPN, proxy or
// antivirus that inspects secure connections is in the way. The release helper (bun, built with
// --use-system-ca) reads the system's roots, but on macOS not every authority the keychains trust
// (Cloudflare WARP's, a company's): their connections fail on the certificate. Those authorities
// are read from the keychains (`security`), each kept only if macOS itself trusts it
// (`security verify-cert`), and passed to bun's fetch (tls.ca) next to the usual roots. Read once
// per run, and only after a certificate failure. Elsewhere, or under node, nothing changes.
import { execFileSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import tls from "node:tls";

const TLS = /CERT|SELF_SIGNED|UNABLE_TO_(GET|VERIFY)|TLS|SSL|ALTNAME/i;
export const isCertError = (e) => TLS.test(e?.cause?.code || e?.code || "") || TLS.test(e?.cause?.message || "");

const PEM = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g;
const KEYCHAINS = () => ["/Library/Keychains/System.keychain", join(homedir(), "Library/Keychains/login.keychain-db")];

// The certificate authorities in the keychains that macOS trusts, as PEM. run: execFileSync's shape.
export function keychainAuthorities({ run = execFileSync, keychains = KEYCHAINS() } = {}) {
  let out = "";
  for (const k of keychains) {
    try { out += run("security", ["find-certificate", "-a", "-p", k], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 10_000 }); } catch {}
  }
  const known = new Set(tls.rootCertificates.map((p) => p.replace(/\s+/g, "")));
  const cas = [...new Set(out.match(PEM) || [])].filter((p) => {
    if (known.has(p.replace(/\s+/g, ""))) return false;
    try { return new X509Certificate(p).ca; } catch { return false; }
  });
  if (!cas.length) return [];
  const dir = mkdtempSync(join(tmpdir(), "workstub-ca-"));
  try {
    return cas.filter((p, i) => {
      const f = join(dir, `${i}.pem`);
      writeFileSync(f, p);
      try { run("security", ["verify-cert", "-c", f, "-p", "basic", "-L", "-q"], { stdio: "ignore", timeout: 10_000 }); return true; } catch { return false; }
    });
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

let extra = null;
export async function netFetch(url, opts = {}, { fetchFn = fetch, authorities = keychainAuthorities, platform = process.platform, bun = !!process.versions.bun } = {}) {
  try { return await fetchFn(url, opts); }
  catch (e) {
    if (platform !== "darwin" || !bun || !isCertError(e)) throw e;
    extra ??= authorities();
    if (!extra.length) throw e;
    return fetchFn(url, { ...opts, tls: { ...opts.tls, ca: [...tls.rootCertificates, ...extra] } });
  }
}
export const resetAuthorities = () => { extra = null; };
