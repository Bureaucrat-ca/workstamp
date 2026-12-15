// The app installs as an app (Add to Home Screen, Install app): the manifest the app links to,
// with icons that exist at the sizes it says, a start page inside its scope, and the iPhone's icon.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const SITE = join(import.meta.dirname, "../site");
const png = (p) => { const b = readFileSync(join(SITE, p)); assert.equal(b.toString("ascii", 1, 4), "PNG", p); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };

test("the app links a manifest that makes it installable", () => {
  const html = readFileSync(join(SITE, "app.html"), "utf8");
  assert.match(html, /<link rel="manifest" href="\/manifest\.webmanifest">/);
  const touch = html.match(/<link rel="apple-touch-icon" href="([^"]+)">/);
  assert.ok(touch);
  assert.deepEqual(png(touch[1]), [180, 180]);
  const m = JSON.parse(readFileSync(join(SITE, "manifest.webmanifest"), "utf8"));
  assert.equal(m.display, "standalone");
  assert.ok(m.name && m.short_name && m.theme_color && m.background_color);
  assert.ok(new URL(m.start_url, "https://workstub.dev").pathname.startsWith(m.scope));
  for (const i of m.icons.filter((i) => i.type === "image/png")) assert.deepEqual(png(i.src), i.sizes.split("x").map(Number), i.src);
  for (const size of ["192x192", "512x512"]) assert.ok(m.icons.some((i) => i.sizes === size && i.purpose === "any"), size);
  assert.ok(m.icons.some((i) => i.purpose === "maskable"));
});

// The app's version, in its problem reports (site/ws/problem.js), is the release's: the release
// workflow sets it with package.json and the plugin's manifests.
test("site/version.json has the version package.json and the plugin manifests have", () => {
  const v = (p) => JSON.parse(readFileSync(join(import.meta.dirname, "..", p), "utf8")).version;
  for (const p of ["site/version.json", ".claude-plugin/plugin.json", ".codex-plugin/plugin.json"]) assert.equal(v(p), v("package.json"), p);
  assert.match(readFileSync(join(import.meta.dirname, "../.github/workflows/release.yml"), "utf8"), /for f in [^;\n]*site\/version\.json/);
});
