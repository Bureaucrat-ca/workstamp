// A small PDF 1.4 writer, no dependencies. Enough for invoices: text in the
// standard 14 fonts (no embedding), word wrap, lines, rectangles, circles, rotated or
// see-through groups, links and document info. Content streams are deflated.
//
// Coordinates are in points with the origin at the top-left of the page and y growing down.
// PDF itself puts the origin at the bottom-left, so every y is flipped on the way out.

import { deflateSync } from "node:zlib";

const SIZES = { letter: [612, 792], a4: [595.28, 841.89] };

// Our short names to the PDF base fonts.
const FONTS = {
  sans: "Helvetica",
  "sans-bold": "Helvetica-Bold",
  serif: "Times-Roman",
  "serif-italic": "Times-Italic",
  mono: "Courier",
  "mono-bold": "Courier-Bold",
};

// Advance widths (1/1000 em) for WinAnsi codes 32..255, taken from the Adobe AFM files.
// 0 marks the five codes WinAnsi leaves empty; we never emit them. Courier is 600 everywhere.
const WIDTHS = {
  "Helvetica": [
    278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
    556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
    1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
    667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
    333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
    556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584, 0,
    556, 0, 222, 556, 333, 1000, 556, 556, 333, 1000, 667, 333, 1000, 0, 611, 0,
    0, 222, 222, 333, 333, 350, 556, 1000, 333, 1000, 500, 333, 944, 0, 500, 667,
    278, 333, 556, 556, 556, 556, 260, 556, 333, 737, 370, 556, 584, 333, 737, 333,
    400, 584, 333, 333, 333, 556, 537, 278, 333, 333, 365, 556, 834, 834, 834, 611,
    667, 667, 667, 667, 667, 667, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278,
    722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611,
    556, 556, 556, 556, 556, 556, 889, 500, 556, 556, 556, 556, 278, 278, 278, 278,
    556, 556, 556, 556, 556, 556, 556, 584, 611, 556, 556, 556, 556, 500, 556, 500,
  ],
  "Helvetica-Bold": [
    278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278,
    556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611,
    975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
    667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556,
    333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611,
    611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584, 0,
    556, 0, 278, 556, 500, 1000, 556, 556, 333, 1000, 667, 333, 1000, 0, 611, 0,
    0, 278, 278, 500, 500, 350, 556, 1000, 333, 1000, 556, 333, 944, 0, 500, 667,
    278, 333, 556, 556, 556, 556, 280, 556, 333, 737, 370, 556, 584, 333, 737, 333,
    400, 584, 333, 333, 333, 611, 556, 278, 333, 333, 365, 556, 834, 834, 834, 611,
    722, 722, 722, 722, 722, 722, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278,
    722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611,
    556, 556, 556, 556, 556, 556, 889, 556, 556, 556, 556, 556, 278, 278, 278, 278,
    611, 611, 611, 611, 611, 611, 611, 584, 611, 611, 611, 611, 611, 556, 611, 556,
  ],
  "Times-Roman": [
    250, 333, 408, 500, 500, 833, 778, 180, 333, 333, 500, 564, 250, 333, 250, 278,
    500, 500, 500, 500, 500, 500, 500, 500, 500, 500, 278, 278, 564, 564, 564, 444,
    921, 722, 667, 667, 722, 611, 556, 722, 722, 333, 389, 722, 611, 889, 722, 722,
    556, 722, 667, 556, 611, 722, 722, 944, 722, 722, 611, 333, 278, 333, 469, 500,
    333, 444, 500, 444, 500, 444, 333, 500, 500, 278, 278, 500, 278, 778, 500, 500,
    500, 500, 333, 389, 278, 500, 500, 722, 500, 500, 444, 480, 200, 480, 541, 0,
    500, 0, 333, 500, 444, 1000, 500, 500, 333, 1000, 556, 333, 889, 0, 611, 0,
    0, 333, 333, 444, 444, 350, 500, 1000, 333, 980, 389, 333, 722, 0, 444, 722,
    250, 333, 500, 500, 500, 500, 200, 500, 333, 760, 276, 500, 564, 333, 760, 333,
    400, 564, 300, 300, 333, 500, 453, 250, 333, 300, 310, 500, 750, 750, 750, 444,
    722, 722, 722, 722, 722, 722, 889, 667, 611, 611, 611, 611, 333, 333, 333, 333,
    722, 722, 722, 722, 722, 722, 722, 564, 722, 722, 722, 722, 722, 722, 556, 500,
    444, 444, 444, 444, 444, 444, 667, 444, 444, 444, 444, 444, 278, 278, 278, 278,
    500, 500, 500, 500, 500, 500, 500, 564, 500, 500, 500, 500, 500, 500, 500, 500,
  ],
  "Times-Italic": [
    250, 333, 420, 500, 500, 833, 778, 214, 333, 333, 500, 675, 250, 333, 250, 278,
    500, 500, 500, 500, 500, 500, 500, 500, 500, 500, 333, 333, 675, 675, 675, 500,
    920, 611, 611, 667, 722, 611, 611, 722, 722, 333, 444, 667, 556, 833, 667, 722,
    611, 722, 611, 500, 556, 722, 611, 833, 611, 556, 556, 389, 278, 389, 422, 500,
    333, 500, 500, 444, 500, 444, 278, 500, 500, 278, 278, 444, 278, 722, 500, 500,
    500, 500, 389, 389, 278, 500, 444, 667, 444, 444, 389, 400, 275, 400, 541, 0,
    500, 0, 333, 500, 556, 889, 500, 500, 333, 1000, 500, 333, 944, 0, 556, 0,
    0, 333, 333, 556, 556, 350, 500, 889, 333, 980, 389, 333, 667, 0, 389, 556,
    250, 389, 500, 500, 500, 500, 275, 500, 333, 760, 276, 500, 675, 333, 760, 333,
    400, 675, 300, 300, 333, 500, 523, 250, 333, 300, 310, 500, 750, 750, 750, 500,
    611, 611, 611, 611, 611, 611, 889, 667, 611, 611, 611, 611, 333, 333, 333, 333,
    722, 667, 722, 722, 722, 722, 722, 675, 722, 722, 722, 722, 722, 556, 611, 500,
    500, 500, 500, 500, 500, 500, 667, 444, 444, 444, 444, 444, 278, 278, 278, 278,
    500, 500, 500, 500, 500, 500, 500, 675, 500, 500, 500, 500, 500, 444, 500, 444,
  ],
};

// Unicode characters that WinAnsi puts in 0x80..0x9F. Latin-1 0xA0..0xFF maps straight across.
const WIN_ANSI_HIGH = {
  "€": 0x80, "‚": 0x82, "ƒ": 0x83, "„": 0x84, "…": 0x85, "†": 0x86, "‡": 0x87, "ˆ": 0x88,
  "‰": 0x89, "Š": 0x8a, "‹": 0x8b, "Œ": 0x8c, "Ž": 0x8e, "‘": 0x91, "’": 0x92, "“": 0x93,
  "”": 0x94, "•": 0x95, "–": 0x96, "—": 0x97, "˜": 0x98, "™": 0x99, "š": 0x9a, "›": 0x9b,
  "œ": 0x9c, "ž": 0x9e, "Ÿ": 0x9f,
  // WinAnsi has no minus sign (U+2212, as in "−$769.23"): its en dash is the one that looks it.
  "−": 0x96,
};

const QUESTION = 0x3f;

const NBSP = 0xa0;
const SPACE = /\p{Zs}/u;

// A JS string to WinAnsi bytes. Other spaces (the narrow no-break space Intl puts in French
// numbers, thin spaces in date ranges) become a no-break space; anything else WinAnsi can't show
// becomes "?".
function toWinAnsi(str) {
  const out = [];
  for (const ch of String(str)) {
    const c = ch.codePointAt(0);
    if ((c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff)) out.push(c);
    else if (SPACE.test(ch)) out.push(NBSP);
    else out.push(WIN_ANSI_HIGH[ch] ?? QUESTION);
  }
  return out;
}

function baseFont(font) {
  const name = FONTS[font];
  if (!name) throw new Error(`pdf: unknown font "${font}" (use ${Object.keys(FONTS).join(", ")})`);
  return name;
}

function charWidth(name, code) {
  if (name.startsWith("Courier")) return 600;
  return WIDTHS[name][code - 32];
}

// Short decimal for content streams: at most 3 places, no trailing zeros, never "-0".
function num(n) {
  const s = (Math.round(n * 1000) / 1000).toString();
  return s === "-0" ? "0" : s;
}

function rgb(color) {
  return color.map(num).join(" ");
}

function hex(bytes) {
  return "<" + Buffer.from(bytes).toString("hex") + ">";
}

// A text string for the Info dictionary or a link: plain ASCII as a literal, otherwise UTF-16BE.
function pdfString(str) {
  str = String(str);
  if (/^[\x20-\x7e]*$/.test(str)) return "(" + str.replace(/[\\()]/g, "\\$&") + ")";
  const utf16 = Buffer.from("﻿" + str, "utf16le").swap16();
  return "<" + utf16.toString("hex") + ">";
}

// Circle drawn as 4 Bézier curves; K puts the control points where the arc stays round.
const K = 0.5522847498;

export function pdf({ size = "letter" } = {}) {
  const dims = SIZES[size];
  if (!dims) throw new Error(`pdf: unknown size "${size}" (use letter or a4)`);
  const [W, H] = dims;

  const pages = []; // { ops: string[], links: [] }
  const fontIds = new Map(); // base font name -> "F1"
  const alphaIds = new Map(); // opacity -> "GS1"
  let info = {};
  let current = null;

  function out(op) {
    if (!current) throw new Error("pdf: call doc.page() before drawing");
    current.ops.push(op);
  }

  function fontId(name) {
    if (!fontIds.has(name)) fontIds.set(name, "F" + (fontIds.size + 1));
    return fontIds.get(name);
  }

  function widthOf(str, font = "sans", size = 10) {
    const name = baseFont(font);
    let units = 0;
    for (const code of toWinAnsi(str)) units += charWidth(name, code);
    return (units * size) / 1000;
  }

  function text(x, y, str, { font = "sans", size = 10, color = [0, 0, 0], align = "left", width } = {}) {
    const name = baseFont(font);
    let left = x;
    if (align === "right") left = (width === undefined ? x : x + width) - widthOf(str, font, size);
    else if (align === "center") left = x + ((width ?? 0) - widthOf(str, font, size)) / 2;
    out(`BT /${fontId(name)} ${num(size)} Tf ${rgb(color)} rg ${num(left)} ${num(H - y)} Td ${hex(toWinAnsi(str))} Tj ET`);
  }

  // Greedy word wrap. Words longer than the width are broken by character.
  function wrap(str, { font = "sans", size = 10, width } = {}) {
    if (!(width > 0)) throw new Error("pdf: wrap needs a positive width");
    const fits = (s) => widthOf(s, font, size) <= width;
    const lines = [];
    for (const para of String(str).split("\n")) {
      let line = "";
      for (let word of para.split(/[ \t]+/).filter(Boolean)) {
        const joined = line ? line + " " + word : word;
        if (fits(joined)) { line = joined; continue; }
        if (line) lines.push(line);
        line = "";
        // Break an overlong word into pieces that fit (at least one character each).
        while (!fits(word)) {
          let cut = 1;
          while (cut < word.length && fits(word.slice(0, cut + 1))) cut++;
          lines.push(word.slice(0, cut));
          word = word.slice(cut);
        }
        line = word;
      }
      lines.push(line);
    }
    return lines;
  }

  function paragraph(x, y, str, { font = "sans", size = 10, width, leading = size * 1.4, color = [0, 0, 0], align } = {}) {
    for (const line of wrap(str, { font, size, width })) {
      if (line) text(x, y, line, { font, size, color, align, width });
      y += leading;
    }
    return y;
  }

  // Stroke and fill settings, then the paint operator: S stroke, f fill, B both, n nothing.
  function paint({ stroke, fill, width = 0.5 }) {
    let ops = "";
    if (fill) ops += `${rgb(fill)} rg `;
    if (stroke) ops += `${rgb(stroke)} RG ${num(width)} w `;
    return { ops, op: stroke && fill ? "B" : stroke ? "S" : fill ? "f" : "n" };
  }

  function line(x1, y1, x2, y2, { width = 0.5, color = [0, 0, 0] } = {}) {
    out(`${rgb(color)} RG ${num(width)} w ${num(x1)} ${num(H - y1)} m ${num(x2)} ${num(H - y2)} l S`);
  }

  function rect(x, y, w, h, opts = {}) {
    const { ops, op } = paint(opts);
    out(`${ops}${num(x)} ${num(H - y - h)} ${num(w)} ${num(h)} re ${op}`);
  }

  function circle(cx, cy, r, opts = {}) {
    const { ops, op } = paint(opts);
    const x = cx, y = H - cy, k = r * K;
    const c = (...p) => p.map(num).join(" ") + " c";
    out([
      ops + `${num(x + r)} ${num(y)} m`,
      c(x + r, y + k, x + k, y + r, x, y + r),
      c(x - k, y + r, x - r, y + k, x - r, y),
      c(x - r, y - k, x - k, y - r, x, y - r),
      c(x + k, y - r, x + r, y - k, x + r, y),
      op,
    ].join(" "));
  }

  // A bar for a chart: a rectangle whose top corners are rounded (radius r), square at its base
  // (y + h). Drawn as a path, so charts stay vectors.
  function bar(x, y, w, h, r = 2, opts = {}) {
    if (!(w > 0 && h > 0)) return;
    r = Math.max(0, Math.min(r, w / 2, h));
    const { ops, op } = paint(opts);
    const X = (v) => num(v), Y = (v) => num(H - v), k = r * K;
    out([
      ops + `${X(x)} ${Y(y + h)} m`,
      `${X(x)} ${Y(y + r)} l`,
      `${X(x)} ${Y(y + r - k)} ${X(x + r - k)} ${Y(y)} ${X(x + r)} ${Y(y)} c`,
      `${X(x + w - r)} ${Y(y)} l`,
      `${X(x + w - r + k)} ${Y(y)} ${X(x + w)} ${Y(y + r - k)} ${X(x + w)} ${Y(y + r)} c`,
      `${X(x + w)} ${Y(y + h)} l h ${op}`,
    ].join(" "));
  }

  // A rectangle with every corner rounded (radius r).
  function roundRect(x, y, w, h, r = 4, opts = {}) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    const { ops, op } = paint(opts);
    const X = (v) => num(v), Y = (v) => num(H - v), k = r * K;
    out([
      ops + `${X(x + r)} ${Y(y)} m`, `${X(x + w - r)} ${Y(y)} l`, `${X(x + w - r + k)} ${Y(y)} ${X(x + w)} ${Y(y + r - k)} ${X(x + w)} ${Y(y + r)} c`,
      `${X(x + w)} ${Y(y + h - r)} l`, `${X(x + w)} ${Y(y + h - r + k)} ${X(x + w - r + k)} ${Y(y + h)} ${X(x + w - r)} ${Y(y + h)} c`,
      `${X(x + r)} ${Y(y + h)} l`, `${X(x + r - k)} ${Y(y + h)} ${X(x)} ${Y(y + h - r + k)} ${X(x)} ${Y(y + h - r)} c`,
      `${X(x)} ${Y(y + r)} l`, `${X(x)} ${Y(y + r - k)} ${X(x + r - k)} ${Y(y)} ${X(x + r)} ${Y(y)} c h ${op}`,
    ].join(" "));
  }

  // Saves the graphics state, applies the rotation and opacity, runs draw(), restores.
  // Positive degrees turn counter-clockwise as seen on the page.
  function group({ rotate = 0, origin = [0, 0], opacity } = {}, draw) {
    out("q");
    if (opacity !== undefined && opacity < 1) {
      const a = Math.max(0, opacity);
      if (!alphaIds.has(a)) alphaIds.set(a, "GS" + (alphaIds.size + 1));
      out(`/${alphaIds.get(a)} gs`);
    }
    if (rotate) {
      const t = (rotate * Math.PI) / 180, cos = Math.cos(t), sin = Math.sin(t);
      const ox = origin[0], oy = H - origin[1];
      // Move origin to 0,0, rotate, move back: one combined matrix.
      const e = ox - cos * ox + sin * oy, f = oy - sin * ox - cos * oy;
      out(`${[cos, sin, -sin, cos, e, f].map((v) => num(Math.abs(v) < 1e-9 ? 0 : v)).join(" ")} cm`);
    }
    try {
      draw();
    } finally {
      out("Q");
    }
  }

  function link(x, y, w, h, url) {
    if (!current) throw new Error("pdf: call doc.page() before drawing");
    current.links.push({ rect: [x, H - y - h, x + w, H - y], url: String(url) });
  }

  function meta({ title, author, subject } = {}) {
    info = { ...info, ...(title !== undefined && { title }), ...(author !== undefined && { author }), ...(subject !== undefined && { subject }) };
  }

  function page() {
    current = { ops: [], links: [] };
    pages.push(current);
  }

  // Lays out the objects, then the xref table of byte offsets and the trailer.
  // comment: one ASCII line placed right after the header (used for the Workstub proof).
  function toBuffer({ comment } = {}) {
    if (pages.length === 0) page();
    const objects = []; // index i holds object number i + 1
    const reserve = () => objects.push(null);
    const set = (n, body) => { objects[n - 1] = body; };

    reserve(); // 1 catalog
    reserve(); // 2 page tree
    const fontRefs = [...fontIds].map(([name, id]) => {
      const n = reserve();
      set(n, `<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`);
      return `/${id} ${n} 0 R`;
    });
    const alphaRefs = [...alphaIds].map(([a, id]) => {
      const n = reserve();
      set(n, `<< /Type /ExtGState /ca ${num(a)} /CA ${num(a)} >>`);
      return `/${id} ${n} 0 R`;
    });
    const resources = `<< /ProcSet [/PDF /Text] /Font << ${fontRefs.join(" ")} >> /ExtGState << ${alphaRefs.join(" ")} >> >>`;

    const kids = [];
    for (const p of pages) {
      const pageNum = reserve();
      const contentNum = reserve();
      const data = deflateSync(Buffer.from(p.ops.join("\n"), "latin1"));
      set(contentNum, [Buffer.from(`<< /Length ${data.length} /Filter /FlateDecode >>\nstream\n`), data, Buffer.from("\nendstream")]);
      const annots = p.links.map(({ rect, url }) => {
        const n = reserve();
        set(n, `<< /Type /Annot /Subtype /Link /Rect [${rect.map(num).join(" ")}] /Border [0 0 0] /A << /S /URI /URI ${pdfString(url)} >> >>`);
        return `${n} 0 R`;
      });
      set(pageNum, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(W)} ${num(H)}] /Resources ${resources} /Contents ${contentNum} 0 R${annots.length ? ` /Annots [${annots.join(" ")}]` : ""} >>`);
      kids.push(`${pageNum} 0 R`);
    }
    set(1, "<< /Type /Catalog /Pages 2 0 R >>");
    set(2, `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${kids.length} >>`);

    const infoNum = reserve();
    const fields = { Title: info.title, Author: info.author, Subject: info.subject };
    const entries = Object.entries(fields).filter(([, v]) => v !== undefined).map(([k, v]) => `/${k} ${pdfString(v)}`);
    set(infoNum, `<< ${entries.join(" ")} /Producer (Workstub) >>`);

    // The binary comment line tells tools the file holds 8-bit data.
    const chunks = [Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n" + (comment ? `%${comment}\n` : ""), "latin1")];
    let offset = chunks[0].length;
    const offsets = [];
    objects.forEach((body, i) => {
      offsets.push(offset);
      const parts = [Buffer.from(`${i + 1} 0 obj\n`), ...[body].flat().map((b) => (Buffer.isBuffer(b) ? b : Buffer.from(b, "latin1"))), Buffer.from("\nendobj\n")];
      for (const part of parts) { chunks.push(part); offset += part.length; }
    });

    // Each xref entry is exactly 20 bytes.
    const xref = [`xref\n0 ${objects.length + 1}\n`, "0000000000 65535 f \n"];
    for (const o of offsets) xref.push(`${String(o).padStart(10, "0")} 00000 n \n`);
    xref.push(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info ${infoNum} 0 R >>\nstartxref\n${offset}\n%%EOF\n`);
    chunks.push(Buffer.from(xref.join(""), "latin1"));
    return Buffer.concat(chunks);
  }

  // Draws the same thing on every page made so far (a watermark, page numbers): draw(index, count).
  function eachPage(draw) {
    const was = current;
    for (const [i, p] of pages.entries()) { current = p; draw(i, pages.length); }
    current = was;
  }

  return { W, H, page, text, wrap, paragraph, widthOf, line, rect, roundRect, bar, circle, group, link, meta, eachPage, toBuffer };
}
