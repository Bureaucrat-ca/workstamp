// The repository's brand images, from the logo (site/favicon.svg) and the site's colors.
//   node tools/brand/brand.mjs
// Writes brand/readme/header.svg + header.png (README), brand/readme/architecture.svg and
// brand/social-preview.png (GitHub's social preview, 1280×640). PNGs are rendered by Chromium
// (Playwright) with Noto Sans, the wordmark's typeface.
import { readFileSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";

const ROOT = new URL("../../", import.meta.url).pathname;
const C = { forest: "#20583d", ink: "#17382b", gold: "#f5c542", mint: "#e5f2ea", sage: "#9dbfad", border: "#dce6df", subtle: "#f4f8f5", muted: "#52645b" };
const FONT = "'Noto Sans', -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif";
const MONO = "ui-monospace, 'SF Mono', Menlo, Consolas, 'DejaVu Sans Mono', monospace";
// The icon, without its own background square: drawn on the brand's green.
const icon = readFileSync(ROOT + "site/favicon.svg", "utf8").replace(/^<svg[^>]*>|<\/svg>$/g, "");

// Laid out for 1280×400; s scales it, dy moves it down.
function header(w, h, { s = 1, dy = 0, foot = "" } = {}) {
  const tagline = true;
  const size = 104 * s;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <rect width="${w}" height="${h}" fill="${C.forest}"/>
  <rect y="${h - 8}" width="${w}" height="8" fill="${C.gold}"/>
  <g transform="translate(0 ${dy})">
  <g transform="translate(${80 * s} ${72 * s}) scale(${size / 64})"><rect width="64" height="64" rx="14" fill="#fff" fill-opacity=".08"/>${icon}</g>
  <text x="${80 * s + size + 28 * s}" y="${72 * s + size * 0.74}" font-family="${FONT}" font-weight="700" font-size="${84 * s}" letter-spacing="${-1.5 * s}" fill="#fff">Workstub</text>
  ${tagline ? `<text x="${80 * s}" y="${262 * s}" font-family="${FONT}" font-weight="700" font-size="${44 * s}" letter-spacing="${-0.6 * s}" fill="${C.gold}">Your work. On the record.</text>
  <text x="${80 * s}" y="${312 * s}" font-family="${FONT}" font-size="${24 * s}" fill="${C.mint}">Automatic time tracking, auditable work records and verifiable invoices</text>
  <text x="${80 * s}" y="${344 * s}" font-family="${FONT}" font-size="${24 * s}" fill="${C.mint}">for AI-assisted developers.</text>` : ""}
  </g>
  ${foot}
</svg>`;
}

const readmeHeader = header(1280, 400);
const social = header(1280, 640, {
  s: 1.25, dy: 40,
  foot: `<text x="100" y="568" font-family="${MONO}" font-size="26" fill="${C.sage}">Plugin for Claude Code and Codex · workstub.dev</text>`,
});

// What runs where, and what crosses to the account.
const box = (x, y, w, h, title, lines, { fill = "#fff", stroke = C.border, titleFill = C.ink } = {}) => `
  <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/>
  <text x="${x + 18}" y="${y + 30}" font-family="${FONT}" font-weight="700" font-size="16" fill="${titleFill}">${title}</text>
  ${lines.map((l, i) => `<text x="${x + 18}" y="${y + 56 + i * 22}" font-family="${FONT}" font-size="13.5" fill="${C.muted}">${l}</text>`).join("")}`;
const arrow = (x1, y1, x2, y2, label, ly = 0, light = false) => `
  <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${light ? C.mint : C.forest}" stroke-width="2" marker-end="url(#${light ? "m" : "a"})"/>
  ${label ? `<text x="${(x1 + x2) / 2}" y="${(y1 + y2) / 2 - 10 + ly}" text-anchor="middle" font-family="${FONT}" font-size="12.5" fill="${C.forest}">${label}</text>` : ""}`;
const L = 20, LW = 520, R = 680, RW = 540; // the two panels
const arch = `<svg xmlns="http://www.w3.org/2000/svg" width="1240" height="580" viewBox="0 0 1240 580" role="img" aria-label="Workstub architecture: the plugin records on your computer and syncs to your Workstub account">
  <defs><marker id="a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="${C.forest}"/></marker><marker id="m" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="${C.mint}"/></marker></defs>
  <rect width="1240" height="580" fill="#fff"/>
  <rect x="${L}" y="20" width="${LW}" height="540" rx="14" fill="${C.subtle}" stroke="${C.border}" stroke-width="1.5"/>
  <text x="${L + 24}" y="56" font-family="${FONT}" font-weight="700" font-size="18" fill="${C.forest}">Your computer</text>
  ${box(L + 24, 76, LW - 48, 84, "Claude Code or Codex", ["You ask in your own words; the agent uses the plugin."])}
  ${box(L + 24, 196, 226, 180, "Recorder (hooks)", ["sh + awk, or PowerShell", "Times, tools, file paths,", "program names, folder", "No prompts, code or output", "Secrets stripped"])}
  ${box(L + 270, 196, 226, 180, "Helper", ["Sign-in, sync, import", "Status line (local cache)", "Record key (stays here)", "From GitHub releases,", "SHA256-checked"])}
  ${box(L + 24, 412, LW - 48, 124, "Workstub folder", ["Plain JSONL records, one file per session", "Each line holds the hash of the line before it", "(a hash chain): readable, exportable, yours"], { fill: "#fffdf3", stroke: C.gold })}
  ${arrow(L + 137, 160, L + 137, 196)}${arrow(L + 137, 376, L + 137, 412)}${arrow(L + 383, 412, L + 383, 376)}
  <rect x="${R}" y="20" width="${RW}" height="540" rx="14" fill="${C.forest}"/>
  <text x="${R + 24}" y="56" font-family="${FONT}" font-weight="700" font-size="18" fill="#fff">Your Workstub account</text>
  <text x="${R + 24}" y="78" font-family="${FONT}" font-size="13.5" fill="${C.mint}">workstub.dev · AWS ca-central-1 (Canada)</text>
  ${box(R + 24, 100, RW - 48, 140, "Work records (free)", ["Settings, clients, one entry per session and day:", "times, hours, summary, client, a hash of the folder", "Full records, encrypted with a key only you hold", "Hours and earnings, answered to your agent"])}
  ${box(R + 24, 260, RW - 48, 150, "Documents (Professional)", ["Excel timesheet, PDF work report and invoice", "Signed by Workstub, timestamped by DigiCert or", "Sectigo (RFC 3161); checkable at workstub.dev/verify", "Scheduled email delivery, client approvals, dashboard"], { stroke: C.gold })}
  ${box(R + 24, 440, RW - 48, 96, "Your client", ["Gets documents by email, if you choose", "Approves through a review link"], { fill: C.mint })}
  ${arrow(L + LW - 24, 118, R - 2, 140, "your agent's requests")}${arrow(L + LW - 24, 286, R - 2, 200, "sync, HTTPS", 30)}
  ${arrow(R + RW / 2, 410, R + RW / 2, 440, "", 0, true)}
</svg>`;

writeFileSync(ROOT + "brand/readme/header.svg", readmeHeader);
writeFileSync(ROOT + "brand/readme/architecture.svg", arch);

const browser = await chromium.launch();
async function png(svg, w, h, file, scale) {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: scale });
  await page.setContent(`<!doctype html><style>body{margin:0}</style>${svg}`);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: ROOT + file, clip: { x: 0, y: 0, width: w, height: h } });
  await page.close();
}
await png(readmeHeader, 1280, 400, "brand/readme/header.png", 2);
await png(social, 1280, 640, "brand/social-preview.png", 1);
await png(arch, 1240, 580, "brand/readme/architecture.png", 2);
await browser.close();
console.log("brand/readme/header.{svg,png}, brand/readme/architecture.{svg,png}, brand/social-preview.png");
