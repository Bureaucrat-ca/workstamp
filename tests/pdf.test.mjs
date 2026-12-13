// Tests for lib/pdf.mjs. Text checks go through pdftotext, so the file must parse for real.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { pdf } from "../lib/pdf.mjs";

const MARGIN = 54;
const ACCENTED = "Café — résumé “quoted” €12";
const LOREM =
  "Refactored the billing module so invoices round hours the same way everywhere, " +
  "added tests for partial days, and fixed the export that dropped the last session of each month. " +
  "Averyveryveryveryveryveryveryveryveryveryveryverylongidentifierthatcannotfit was split too.";

function sample() {
  const doc = pdf({ size: "letter" });
  doc.meta({ title: "Invoice 0042", author: "Café Dev", subject: "Work report" });
  doc.page();
  doc.text(MARGIN, 72, "Invoice 0042", { font: "sans-bold", size: 20 });
  doc.text(MARGIN, 100, ACCENTED, { font: "serif", size: 12 });
  const end = doc.paragraph(MARGIN, 130, LOREM, { size: 10, width: 300 });
  doc.line(MARGIN, end, doc.W - MARGIN, end, { width: 1, color: [0.6, 0.6, 0.6] });
  const right = doc.W - MARGIN;
  doc.text(MARGIN, end + 20, "Hours", { font: "mono" });
  doc.text(right, end + 20, "1,234.50", { align: "right" });
  doc.text(MARGIN, end + 36, "Total", { font: "sans-bold" });
  doc.text(MARGIN, end + 36, "$9,876.00", { font: "sans-bold", align: "right", width: right - MARGIN });
  doc.text(MARGIN, end + 52, "centered", { align: "center", width: right - MARGIN, font: "serif-italic" });
  doc.rect(MARGIN, end + 70, 200, 40, { stroke: [0, 0, 0], fill: [0.95, 0.95, 0.9], width: 1 });
  doc.group({ rotate: 30, origin: [450, 600], opacity: 0.4 }, () => {
    doc.circle(450, 600, 40, { fill: [0.04, 0.48, 0.32], stroke: [0, 0.3, 0], width: 2 });
    doc.text(420, 604, "PAID", { font: "sans-bold", size: 14, color: [0, 0.4, 0] });
  });
  doc.text(MARGIN, 700, "workstamp.dev", { color: [0, 0, 0.8] });
  doc.link(MARGIN, 690, doc.widthOf("workstamp.dev"), 14, "https://workstamp.dev/?a=(1)");
  doc.page();
  doc.text(MARGIN, 72, "Page two: session log", { font: "sans-bold", size: 14 });
  doc.text(MARGIN, 100, "Second page body", { font: "mono-bold" });
  return doc;
}

function pdftotext(buf, ...args) {
  const dir = mkdtempSync(join(tmpdir(), "pdf-test-"));
  try {
    const file = join(dir, "out.pdf");
    writeFileSync(file, buf);
    return execFileSync("/usr/bin/pdftotext", [...args, file, "-"], { encoding: "utf8" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("widthOf uses AFM widths", () => {
  const doc = pdf();
  // Helvetica H=722 e=556 l=222 l=222 o=556 -> 2278/1000 * 10
  assert.ok(Math.abs(doc.widthOf("Hello", "sans", 10) - 22.78) < 1e-9);
  assert.ok(Math.abs(doc.widthOf("Hello", "mono", 10) - 30) < 1e-9);
  assert.ok(Math.abs(doc.widthOf("Hi", "sans-bold", 10) - 10) < 1e-9); // 722 + 278
  assert.ok(Math.abs(doc.widthOf("é€", "serif", 10) - 9.44) < 1e-9); // 444 + 500
  assert.ok(Math.abs(doc.widthOf("—", "serif-italic", 10) - 8.89) < 1e-9); // emdash 889
});

test("sizes", () => {
  assert.deepEqual([pdf().W, pdf().H], [612, 792]);
  const a4 = pdf({ size: "a4" });
  assert.deepEqual([a4.W, a4.H], [595.28, 841.89]);
  assert.throws(() => pdf({ size: "legal" }));
});

test("wrap never returns a line wider than width", () => {
  const doc = pdf();
  for (const width of [40, 80, 150, 300]) {
    for (const font of ["sans", "sans-bold", "serif", "mono"]) {
      const lines = doc.wrap(LOREM + "\n\nSecond paragraph.", { font, size: 11, width });
      for (const l of lines) assert.ok(doc.widthOf(l, font, 11) <= width, `${font} ${width}: "${l}"`);
      assert.equal(lines.join(" ").replace(/\s+/g, ""), (LOREM + "Second paragraph.").replace(/\s+/g, ""));
      assert.ok(lines.includes(""), "blank line kept");
    }
  }
  assert.deepEqual(doc.wrap("a\nb", { width: 100 }), ["a", "b"]);
});

test("paragraph returns the next baseline", () => {
  const doc = pdf();
  doc.page();
  const n = doc.wrap(LOREM, { width: 200 }).length;
  assert.ok(Math.abs(doc.paragraph(10, 100, LOREM, { width: 200 }) - (100 + n * 14)) < 1e-9);
});

test("drawing before page() throws", () => {
  assert.throws(() => pdf().text(0, 0, "x"), /page\(\)/);
});

test("pdftotext reads the document", () => {
  const buf = sample().toBuffer();
  const out = pdftotext(buf, "-layout");
  const [first, second] = out.split("\f");
  for (const s of ["Invoice 0042", ACCENTED, "Refactored the billing", "1,234.50", "$9,876.00", "centered", "workstamp.dev"]) {
    assert.ok(first.includes(s), `page 1 missing ${s}\n${first}`);
  }
  assert.ok(second.includes("Page two: session log"));
  assert.ok(second.includes("Second page body"));
  assert.ok(!first.includes("Page two"));
  // Layout mode splits rotated text across rows; raw mode keeps it in one piece.
  assert.ok(pdftotext(buf, "-raw").includes("PAID"));

  const info = execFileSync("/usr/bin/pdfinfo", ["-"], { input: buf, encoding: "utf8" });
  assert.match(info, /Title:\s+Invoice 0042/);
  assert.match(info, /Author:\s+Café Dev/);
  assert.match(info, /Pages:\s+2/);
});

test("right-aligned text ends at the right margin", () => {
  const buf = sample().toBuffer();
  const html = pdftotext(buf, "-bbox", "-f", "1", "-l", "1");
  for (const word of ["1,234.50", "$9,876.00"]) {
    const m = html.match(new RegExp(`xMax="([\\d.]+)"[^>]*>${word.replace(/[$.]/g, "\\$&")}<`));
    assert.ok(m, `no bbox for ${word}`);
    assert.ok(Math.abs(Number(m[1]) - (612 - MARGIN)) < 0.5, `${word} ends at ${m[1]}`);
  }
});

test("structure: xref offsets, link, opacity, rotation", () => {
  const buf = sample().toBuffer();
  const s = buf.toString("latin1");
  const startxref = Number(s.match(/startxref\n(\d+)/)[1]);
  assert.equal(s.slice(startxref, startxref + 4), "xref");
  const entries = s.slice(startxref).match(/^(\d{10}) 00000 n $/gm);
  entries.forEach((e, i) => assert.equal(s.slice(Number(e.slice(0, 10))).split("\n")[0], `${i + 1} 0 obj`));
  assert.match(s, /\/URI \(https:\/\/workstamp\.dev\/\?a=\\\(1\\\)\)/);
  assert.match(s, /\/ca 0\.4 \/CA 0\.4/);
  const streams = [...s.matchAll(/stream\n([\s\S]*?)\nendstream/g)].map((m) => inflateSync(Buffer.from(m[1], "latin1")).toString("latin1"));
  assert.match(streams[0], /q\n\/GS1 gs\n0\.866 0\.5 -0\.5 0\.866 [-\d.]+ [-\d.]+ cm/);
  assert.match(streams[0], / c B\n/);
});
