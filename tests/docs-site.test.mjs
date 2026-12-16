// The docs pages are written by scripts/docs-site.mjs: the files in site/ must be what it writes,
// every docs link must lead to a page and section that exist, and the old one-page anchors must
// each have a home.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { GROUPS, OLD_ANCHORS, PAGES, render } from "../scripts/docs-site.mjs";

const site = (f) => new URL(`../site/${f}`, import.meta.url);

test("site/docs.html and site/docs/*.html are what scripts/docs-site.mjs writes", () => {
  for (const [f, html] of Object.entries(render())) assert.equal(readFileSync(site(f), "utf8"), html, `${f}: run node scripts/docs-site.mjs`);
});

test("every page is in the sidebar once, and every page asked for exists", () => {
  const listed = GROUPS.flatMap(([, s]) => s);
  assert.deepEqual([...listed].sort(), Object.keys(PAGES).sort());
  assert.equal(new Set(listed).size, listed.length);
  for (const slug of ["install", "claude-code", "codex", "first-session", "recording", "tasks", "clients", "status-line", "documents", "cli", "mcp-api", "sync", "integrity", "encryption", "troubleshooting", "uninstall", "account"]) assert.ok(PAGES[slug], slug);
});

test("every /docs link, on every page of the site, leads to a page and section that exist", () => {
  const pages = render();
  const ids = (html) => new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
  const files = { ...pages };
  for (const f of ["index.html", "account.html", "contact.html", "privacy.html", "terms.html", "verify.html", "app.html"]) files[f] = readFileSync(site(f), "utf8");
  for (const [f, html] of Object.entries(files)) for (const [, path, hash] of html.matchAll(/href="(\/docs(?:\/[a-z-]+)?)(?:#([^"]+))?"/g)) {
    const target = path === "/docs" ? "docs.html" : `docs/${path.slice(6)}.html`;
    assert.ok(pages[target] && existsSync(site(target)), `${f}: ${path}`);
    if (hash) assert.ok(ids(pages[target]).has(hash), `${f}: ${path}#${hash}`);
  }
});

test("the old anchors each go to a section that exists, and docs.js knows the same ones", () => {
  const pages = render();
  for (const [a, to] of Object.entries(OLD_ANCHORS)) {
    const [path, hash] = to.split("#");
    const html = pages[`docs/${path.slice(6)}.html`];
    assert.ok(html, a);
    if (hash) assert.match(html, new RegExp(`id="${hash}"`), a);
    assert.match(pages["docs.html"], new RegExp(`id="${a}"`), `the index keeps #${a}`);
  }
  const js = readFileSync(site("pages/docs.js"), "utf8");
  const OLD = Function(`${/const OLD = (\{[\s\S]*?\});/.exec(js)[0]} return OLD;`)();
  assert.deepEqual(OLD, OLD_ANCHORS);
});

test("search engines: robots.txt names the sitemap, which lists every public page, each with its canonical link", async () => {
  const { readFileSync, existsSync } = await import("node:fs");
  const robots = readFileSync("site/robots.txt", "utf8");
  assert.match(robots, /^Sitemap: https:\/\/workstub\.dev\/sitemap\.xml$/m);
  const { PUBLIC } = await import("../scripts/docs-site.mjs");
  for (const p of PUBLIC) {
    const file = `site/${p || "index"}.html`;
    assert.ok(existsSync(file), file);
    assert.ok(readFileSync(file, "utf8").includes(`<link rel="canonical" href="https://workstub.dev/${p}">`), `${file} has its canonical link`);
  }
});
