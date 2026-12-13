// The documents and the client's email in English, French and Spanish (lib/i18n.mjs), read
// back the way a client would: pdftotext for the PDFs, the XML inside the .xlsx.
process.env.TZ = "America/Toronto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeDoc, letter, clientSubject } from "../lib/paperwork.mjs";
import { localeOf, t } from "../lib/i18n.mjs";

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
const xlsxText = (buf) => { const f = join(dir, `${Math.random()}.xlsx`); writeFileSync(f, buf); return execFileSync("unzip", ["-p", f], { encoding: "utf8" }); };
const make = (doc, locale) => makeDoc({ name: "Northwind", c: client(locale), me: { ...me }, contractor: { name: "Lena Ortiz" }, doc, period, list, number: "2027-0001", now });
const shots = process.env.WORKSTAMP_SHOTS; // a folder: write one invoice per language as PNG

const expect = {
  "en-CA": { invoice: ["INVOICE", "No. 2027-0001", "Issued January 4, 2027", "Due February 18, 2027", "BILLED TO", "Attn: Claire Dubé", "Tax ID EU123", "Work from December 1, 2026 to December 31, 2026", "WORK", "HOURS", "AMOUNT", "Subtotal", "TOTAL DUE, CAD", "12.75 hours at $112.50 an hour", "$1,649.18", "Dec 8, 2026", "PO 4471", "Backed by 3 recorded sessions", "12 tool calls across 3 files"],
    report: ["WORK REPORT", "December 1, 2026 to December 31, 2026", "3 pieces of work over 2 days, 12.75 hours.", "What was done", "3 files changed", "Hours are billable hours"],
    sheet: ["Timesheet", "About", "Recorded h", "Billable h", "Period", "Dec 1, 2026 to Dec 31, 2026", "Billable hours start as recorded time"] },
  "fr-CA": { invoice: ["FACTURE", "N° 2027-0001", "Émise le 4 janvier 2027", "Échéance le 18 février 2027", "FACTURÉ À", "À l’attention de : Claire Dubé", "Numéro de taxe EU123", "Travaux du 1 décembre 2026 au 31 décembre 2026", "TRAVAUX", "HEURES", "MONTANT", "Sous-total", "TOTAL À PAYER, CAD", "12,75 heures à 112,50 $ l’heure", "1 649,18 $", "TVQ 9,975 %", "8 déc. 2026", "Appuyée par 3 sessions enregistrées", "12 appels d’outils sur 3 fichiers", "«à confirmer»"],
    report: ["RAPPORT DE TRAVAIL", "Du 1 décembre 2026 au 31 décembre 2026", "3 tâches sur 2 jours, 12,75 heures.", "Travail effectué", "3 fichiers modifiés", "arrondi au quart d’heure"],
    sheet: ["Feuille de temps", "À propos", "H enregistrées", "H facturables", "Période", "du 1 déc. 2026 au 31 déc. 2026", "Taux", "Montant"] },
  "es-ES": { invoice: ["FACTURA", "N.º 2027-0001", "Emitida el 4 de enero de 2027", "Vence el 18 de febrero de 2027", "FACTURADO A", "A la atención de Claire Dubé", "Número fiscal EU123", "Trabajo del 1 de diciembre de 2026 al 31 de diciembre de 2026", "TRABAJO", "HORAS", "IMPORTE", "Subtotal", "TOTAL A PAGAR, CAD", "12,75 horas a 112,50 $ la hora", "1649,18 $", "8 dic 2026", "Respaldada por 3 sesiones registradas", "12 llamadas a herramientas en 3 archivos", "¿listo? ¡sí!"],
    report: ["INFORME DE TRABAJO", "Del 1 de diciembre de 2026 al 31 de diciembre de 2026", "3 trabajos en 2 días, 12,75 horas.", "Trabajo realizado", "3 archivos modificados"],
    sheet: ["Hoja de horas", "Acerca de", "H registradas", "H facturables", "Período", "del 1 dic 2026 al 31 dic 2026", "Tarifa", "Importe"] },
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
    assert.ok(!out.replace("¿listo?", "").includes("?"), `a character the PDF can't show became "?"\n${out}`);
    const report = flat(text(make("report", locale).files[0][1]));
    for (const w of want.report) assert.ok(report.includes(flat(w)), `${locale} report missing "${w}"\n${report}`);
    assert.ok(!report.replace("¿listo?", "").includes("?"), report);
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

test("the client's email: subject and letter in their language, addressed to the contact", () => {
  const items = [{ doc: "invoice", period }, { doc: "report", period }];
  const fr = client("fr-CA");
  assert.equal(clientSubject({ c: fr, me, items }), "Lena Ortiz : facture, rapport de travail, du 1 déc. 2026 au 31 déc. 2026");
  const body = letter({ name: "Northwind", c: fr, me, items, forClient: true });
  assert.match(body, /^Bonjour Claire Dubé,\n\nVeuillez trouver ci-joint la facture du 1 déc\. 2026 au 31 déc\. 2026 et le rapport de travail du/);
  assert.match(letter({ name: "Northwind", c: client("es-MX"), me, items, forClient: true }), /^Hola, Claire Dubé:\n\nLe adjunto la factura del 1 dic 2026 al 31 dic 2026 y el informe de trabajo/);
  assert.match(letter({ name: "Northwind", c: { }, me, items, forClient: true }), /^Hello,\n\nAttached: the invoice for Dec 1, 2026 to Dec 31, 2026 and the work report for/);
  assert.match(letter({ name: "Northwind", c: fr, me, items }), /^Your Workstamp delivery for Northwind:/, "your own email stays in English");
});

test("the client's email links to the approval page; the page's words come in each language", () => {
  const items = [{ doc: "invoice", period }];
  const url = "https://workstamp.dev/approve#tok";
  assert.match(letter({ name: "Northwind", c: client("fr-CA"), me, items, forClient: true, approve: url }), /\n\nVérifier et approuver : https:\/\/workstamp\.dev\/approve#tok\n/);
  assert.match(letter({ name: "Northwind", c: client("es-MX"), me, items, forClient: true, approve: url }), /Revisar y aprobar: https/);
  assert.match(letter({ name: "Northwind", c: {}, me, items, forClient: true, approve: url }), /Review and approve: https/);
  assert.doesNotMatch(letter({ name: "Northwind", c: {}, me, items, forClient: true }), /approve/);
  for (const k of ["approve.title", "approve.approve", "approve.question", "approve.approvedOn", "approve.expired"]) {
    const [en, fr, es] = ["en-CA", "fr-CA", "es-ES"].map((l) => t(l, k, { date: "x", from: "y", by: "" }));
    assert.ok(en && fr && es && en !== fr && fr !== es, k);
  }
});

test.after(() => rmSync(dir, { recursive: true, force: true }));
