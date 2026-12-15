// The documents and the client's email in English, French and Spanish (lib/i18n.mjs), read
// back the way a client would: pdftotext for the PDFs, the XML inside the .xlsx.
process.env.TZ = "America/Toronto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeDoc } from "../lib/paperwork.mjs";
import { localeOf, t } from "../lib/i18n.mjs";
import { unzipText } from "./unzip.mjs";

const period = { from: new Date("2026-12-01T00:00:00").toISOString(), until: new Date("2027-01-01T00:00:00").toISOString() };
const now = new Date("2027-01-04T12:00:00");
const entry = (n, date, hours, description) => ({
  key: `s${n}|${date}`, kind: "recorded", date, start: `${date}T14:00:00.000Z`, end: `${date}T16:00:00.000Z`, session: `s${n}`, short: `s_00000${n}`, agent: "claude-code",
  recorded: hours, hours, description, billable: true, edited: [], files: 3, head: "a".repeat(64),
});
const list = [entry(1, "2026-12-08", 7.5, "Paiement en deux étapes — señal «à confirmer»"), entry(2, "2026-12-09", 4, "12 tool calls across 3 files"), entry(3, "2026-12-09", 1.25, "Café ¿listo? ¡sí!")];
const me = { from: "Lena Ortiz", email: "lena@example.com", address: "12 Rue Example\nMontréal QC", currency: "CAD", dueDays: 15, taxes: [{ name: "TPS", rate: 5 }, { name: "TVQ", rate: 9.975 }] };
const client = (locale) => ({ rate: 112.5, address: "1 Main St\nOttawa ON", contact: "Claire Dubé", taxId: "EU123", dueDays: 45, notes: "PO 4471", locale });

const dir = mkdtempSync(join(tmpdir(), "ws-i18n-"));
const text = (buf) => { const f = join(dir, `${Math.random()}.pdf`); writeFileSync(f, buf); return execFileSync("pdftotext", ["-layout", f, "-"], { encoding: "utf8" }); };
const rawText = (buf) => { const f = join(dir, `${Math.random()}.pdf`); writeFileSync(f, buf); return execFileSync("pdftotext", ["-raw", f, "-"], { encoding: "utf8" }); }; // a preview, in drawing order
const xlsxText = (buf) => unzipText(Buffer.from(buf));
const make = (doc, locale, extra = {}) => makeDoc({ name: "Northwind", c: client(locale), me: { ...me }, contractor: { name: "Lena Ortiz" }, doc, period, list, number: "2027-0001", now, ...extra });
const shots = process.env.WORKSTUB_SHOTS; // a folder: write one invoice per language as PNG

const expect = {
  "en-CA": { invoice: ["INVOICE", "INVOICE NO. 2027-0001", "DATE January 4, 2027", "DUE DATE February 18, 2027", "TERMS Net 45", "FROM", "BILL TO", "Attn: Claire Dubé", "Tax ID: EU123", "SERVICE PERIOD December 1, 2026 to December 31, 2026", "DESCRIPTION", "HOURS", "RATE", "AMOUNT", "Hours 12.75", "Subtotal", "TPS (5%)", "Total due (CAD) $1,649.18", "PO 4471", "Professional services 12.75 $112.50 $1,434.38"],
    gone: ["hours at", "added by hand", "AMOUNT DUE", "Due February"],
    sheet: ["Timesheet", "Verification", "Record head", "Recorded h", "Billable h", "Period", "Dec 1, 2026 to Dec 31, 2026", "Source", "Recorded", "Files"],
    preview: ["TIMESHEET", "December 1, 2026 to December 31, 2026", "SOURCE", "Recorded", "Total 12.75", "Dec 8, 2026", "Development work"] },
  "fr-CA": { invoice: ["FACTURE", "FACTURE N° 2027-0001", "DATE 4 janvier 2027", "ÉCHÉANCE 18 février 2027", "CONDITIONS Net 45 jours", "DE", "FACTURER À", "À l’attention de : Claire Dubé", "Numéro de taxe : EU123", "PÉRIODE DE SERVICE Du 1 décembre 2026 au 31 décembre 2026", "DESCRIPTION", "HEURES", "TAUX", "MONTANT", "Heures 12,75", "Sous-total", "Total à payer (CAD) 1 649,18 $", "TVQ (9,975 %)", "Services professionnels 12,75 112,50 $ 1 434,38 $"],
    gone: ["l’heure", "ajouté à la main", "MONTANT DÛ", "Échéance le"],
    sheet: ["Feuille de temps", "Vérification", "Fin du registre", "H enregistrées", "H facturables", "Période", "du 1 déc. 2026 au 31 déc. 2026", "Taux", "Montant", "Source", "Enregistré", "Fichiers"],
    preview: ["FEUILLE DE TEMPS", "Du 1 décembre 2026 au 31 décembre 2026", "SOURCE", "Enregistré", "Total 12,75", "8 déc. 2026", "Travaux de développement", "señal «à confirmer»"] },
  "es-ES": { invoice: ["FACTURA", "FACTURA N.º 2027-0001", "FECHA 4 de enero de 2027", "VENCIMIENTO 18 de febrero de 2027", "CONDICIONES Neto a 45 días", "DE", "FACTURAR A", "A la atención de Claire Dubé", "Número fiscal: EU123", "PERÍODO DEL SERVICIO", "Del 1 de diciembre de 2026 al 31 de", "DESCRIPCIÓN", "HORAS", "TARIFA", "IMPORTE", "Horas 12,75", "Subtotal", "Total a pagar (CAD) 1649,18 $", "Servicios profesionales 12,75 112,50 $ 1434,38 $"],
    gone: ["la hora", "añadido a mano", "IMPORTE A PAGAR", "Vence el"],
    sheet: ["Hoja de horas", "Verificación", "Final del registro", "H registradas", "H facturables", "Período", "del 1 dic 2026 al 31 dic 2026", "Tarifa", "Importe", "Origen", "Registrado", "Archivos"],
    preview: ["HOJA DE HORAS", "Del 1 de diciembre de 2026 al 31 de diciembre de 2026", "ORIGEN", "Registrado", "Total 12,75", "8 dic 2026", "Trabajo de desarrollo", "¿listo? ¡sí!"] },
};
// pdftotext reads a no-break space as a space; compare with every kind of space as one.
const flat = (s) => s.replace(/[\s   ]+/g, " ");

for (const [locale, want] of Object.entries(expect)) {
  test(`documents in ${locale}: words, dates, numbers and money for that locale, nothing unreadable`, () => {
    const inv = make("invoice", locale);
    assert.equal(inv.invoice.due, "2027-02-18", "the client's 45 days, not yours");
    assert.equal(inv.invoice.notes, "PO 4471", "the client's notes, not yours");
    const pdf = inv.files.find(([n]) => n.endsWith(".pdf"))[1];
    const out = flat(text(pdf));
    for (const w of want.invoice) assert.ok(out.includes(flat(w)), `${locale} invoice missing "${w}"\n${out}`);
    for (const w of want.gone) assert.ok(!out.includes(flat(w)), `${locale} invoice still says "${w}"\n${out}`);
    assert.ok(!out.replace("¿listo?", "").includes("?"), `a character the PDF can't show became "?"\n${out}`);
    const preview = flat(rawText(make("timesheet", locale, { preview: true }).files[0][1]));
    for (const w of want.preview) assert.ok(preview.includes(flat(w)), `${locale} timesheet preview missing "${w}"\n${preview}`);
    assert.ok(!preview.replace("¿listo?", "").includes("?"), preview);
    const sheet = flat(xlsxText(make("timesheet", locale).files[0][1]));
    for (const w of want.sheet) assert.ok(sheet.includes(flat(w)), `${locale} timesheet missing "${w}"`);
    if (shots) { mkdirSync(shots, { recursive: true }); const f = join(shots, `inv-${locale.slice(0, 2)}.pdf`); writeFileSync(f, pdf); execFileSync("pdftoppm", ["-png", "-r", "110", "-singlefile", f, f.slice(0, -4)]); }
  });
}

test("the locale: the client's, else yours (a bare language takes your region if it matches), else en-CA; unknown languages read in English, formatted their way", () => {
  assert.equal(localeOf({}, {}), "en-CA");
  assert.equal(localeOf({}, { locale: "fr-FR" }), "fr-FR");
  assert.equal(localeOf({ locale: "fr" }, { locale: "fr-FR" }), "fr-FR");
  assert.equal(localeOf({ locale: "fr" }, { locale: "en-US" }), "fr-CA");
  assert.equal(localeOf({ locale: "es" }, {}), "es-ES");
  assert.equal(localeOf({ locale: "es-MX" }, { locale: "fr-CA" }), "es-MX");
  assert.equal(t("de-DE", "invoice"), "Invoice");
  const out = flat(text(make("invoice", "de-DE").files.find(([n]) => n.endsWith(".pdf"))[1]));
  assert.ok(out.includes("INVOICE") && out.includes("1.649,18 $") && out.includes("4. Januar 2027"), out);
});

test("no words for the client's email or approval page remain: Workstub writes to you only", () => {
  for (const k of ["hello", "attached", "subject", "approveLink", "approve.title"]) for (const l of ["en-CA", "fr-CA", "es-ES"]) assert.throws(() => t(l, k), `${l} ${k}`);
});

test.after(() => rmSync(dir, { recursive: true, force: true }));
