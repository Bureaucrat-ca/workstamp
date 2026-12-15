// What the client sees, in their language: the documents (invoice, timesheet). One
// table of messages per language; numbers, money, dates, lists and plurals come from Intl,
// formatted for the client's locale.
//
// A client's locale (e.g. "fr-CA") falls back to your settings' locale, then to en-CA. Its
// language picks the messages (English for languages not below); the whole locale picks the
// formatting. A bare language ("fr") takes your settings' region when it matches, else REGION.
// The app, the CLI and your own emails stay in English.

const REGION = { en: "en-CA", fr: "fr-CA", es: "es-ES" };

// A message is text with {vars}, or { one, other, ... } chosen by Intl.PluralRules on vars.n.
const MESSAGES = {
  en: {
    invoice: "Invoice", billedTo: "Bill to", attn: "Attn: {name}", taxId: "Tax ID: {id}", registration: "{name}: {number}",
    services: "Professional services", share: "Share", monthlyFee: "Monthly fee", unpaidTime: "Unpaid time", unpaidLine: "Unpaid time · {date} · {h} h",
    work: "Work", hours: "Hours", amount: "Amount", subtotal: "Subtotal",
    hoursCount: { one: "{h} hour", other: "{h} hours" }, workFrom: "Work from {from} to {to}", span: "{from} to {to}",
    sessions: { one: "{n} recorded session", other: "{n} recorded sessions" },
    invoiceRecord: "Backed by {sessions} · record {root}",
    invoiceFor: "Invoice for {client}",
    devWork: "Development work",
    timesheet: "Timesheet", date: "Date", start: "Start", end: "End", session: "Session", agent: "Agent", recordedH: "Recorded h", billableH: "Billable h", rate: "Rate", total: "Total",
    client: "Client", period: "Period", record: "Record",
    verification: "Verification", verifyAt: "Verify at", signed: "Digitally signed and timestamped", recordHead: "Record head",
    range: "{from} to {to}",
    from: "From", currency: "Currency", invoiceNo: "Invoice no.", dueDate: "Due date", terms: "Terms", termsDays: "Net {n}", onReceipt: "On receipt",
    servicePeriod: "Service period", inCurrency: "{label} ({currency})", description: "Description", totalDueIn: "Total due ({currency})", payment: "Payment", page: "Page {n} of {count}",
    recorded: "Recorded",
    payHolder: "Account holder: ", payEtransfer: "Interac e-Transfer: ", payZelle: "Zelle: ", payOnline: "Pay online: ", payBank: "Bank: ",
    payEft: "Direct deposit (EFT)", payAch: "ACH transfer", payWire: "Wire transfer", payBankTransfer: "Bank transfer", payIntlWire: "International wire transfer",
    payInstitution: "Institution", payTransit: "Transit", payAccount: "Account", payRouting: "Routing", paySortCode: "Sort code", payChecking: "checking", paySavings: "savings",
    addedByHand: "Added by hand", source: "Source", files: "Files",
  },
  fr: {
    invoice: "Facture", billedTo: "Facturer à", attn: "À l’attention de : {name}", taxId: "Numéro de taxe : {id}", registration: "{name} : {number}",
    services: "Services professionnels", share: "Part", monthlyFee: "Honoraires mensuels", unpaidTime: "Temps non rémunéré", unpaidLine: "Temps non rémunéré · {date} · {h} h",
    work: "Travaux", hours: "Heures", amount: "Montant", subtotal: "Sous-total",
    hoursCount: { one: "{h} heure", other: "{h} heures" }, workFrom: "Travaux du {from} au {to}", span: "Du {from} au {to}",
    sessions: { one: "{n} session enregistrée", other: "{n} sessions enregistrées" },
    invoiceRecord: "Appuyée par {sessions} · registre {root}",
    invoiceFor: "Facture pour {client}",
    devWork: "Travaux de développement",
    timesheet: "Feuille de temps", date: "Date", start: "Début", end: "Fin", session: "Session", agent: "Agent", recordedH: "H enregistrées", billableH: "H facturables", rate: "Taux", total: "Total",
    client: "Client", period: "Période", record: "Registre",
    verification: "Vérification", verifyAt: "Vérifier sur", signed: "Signée numériquement et horodatée", recordHead: "Fin du registre",
    range: "du {from} au {to}",
    from: "De", currency: "Devise", invoiceNo: "Facture n°", dueDate: "Échéance", terms: "Conditions", termsDays: "Net {n} jours", onReceipt: "À réception",
    servicePeriod: "Période de service", inCurrency: "{label} ({currency})", description: "Description", totalDueIn: "Total à payer ({currency})", payment: "Paiement", page: "Page {n} sur {count}",
    recorded: "Enregistré",
    payHolder: "Titulaire du compte : ", payEtransfer: "Virement Interac : ", payZelle: "Zelle : ", payOnline: "Payer en ligne : ", payBank: "Banque : ",
    payEft: "Dépôt direct (TEF)", payAch: "Virement ACH", payWire: "Virement bancaire", payBankTransfer: "Virement bancaire", payIntlWire: "Virement international",
    payInstitution: "Institution", payTransit: "Transit", payAccount: "Compte", payRouting: "N° d’acheminement (ABA)", paySortCode: "Sort code", payChecking: "chèques", paySavings: "épargne",
    addedByHand: "Ajouté à la main", source: "Source", files: "Fichiers",
  },
  es: {
    invoice: "Factura", billedTo: "Facturar a", attn: "A la atención de {name}", taxId: "Número fiscal: {id}", registration: "{name}: {number}",
    services: "Servicios profesionales", share: "Proporción", monthlyFee: "Cuota mensual", unpaidTime: "Tiempo no remunerado", unpaidLine: "Tiempo no remunerado · {date} · {h} h",
    work: "Trabajo", hours: "Horas", amount: "Importe", subtotal: "Subtotal",
    hoursCount: { one: "{h} hora", other: "{h} horas" }, workFrom: "Trabajo del {from} al {to}", span: "Del {from} al {to}",
    sessions: { one: "{n} sesión registrada", other: "{n} sesiones registradas" },
    invoiceRecord: "Respaldada por {sessions} · registro {root}",
    invoiceFor: "Factura para {client}",
    devWork: "Trabajo de desarrollo",
    timesheet: "Hoja de horas", date: "Fecha", start: "Inicio", end: "Fin", session: "Sesión", agent: "Agente", recordedH: "H registradas", billableH: "H facturables", rate: "Tarifa", total: "Total",
    client: "Cliente", period: "Período", record: "Registro",
    verification: "Verificación", verifyAt: "Verificar en", signed: "Firmada digitalmente y con sello de tiempo", recordHead: "Final del registro",
    range: "del {from} al {to}",
    from: "De", currency: "Moneda", invoiceNo: "Factura n.º", dueDate: "Vencimiento", terms: "Condiciones", termsDays: "Neto a {n} días", onReceipt: "Al recibirla",
    servicePeriod: "Período del servicio", inCurrency: "{label} ({currency})", description: "Descripción", totalDueIn: "Total a pagar ({currency})", payment: "Pago", page: "Página {n} de {count}",
    recorded: "Registrado",
    payHolder: "Titular de la cuenta: ", payEtransfer: "Transferencia Interac: ", payZelle: "Zelle: ", payOnline: "Pagar en línea: ", payBank: "Banco: ",
    payEft: "Depósito directo (EFT)", payAch: "Transferencia ACH", payWire: "Transferencia bancaria", payBankTransfer: "Transferencia bancaria", payIntlWire: "Transferencia internacional",
    payInstitution: "Institución", payTransit: "Tránsito", payAccount: "Cuenta", payRouting: "Ruta (ABA)", paySortCode: "Sort code", payChecking: "corriente", paySavings: "ahorros",
    addedByHand: "Añadido a mano", source: "Origen", files: "Archivos",
  },
};

export const LOCALE = /^[a-z]{2,3}(-[A-Z]{2})?$/;
const supported = (l) => { try { return Intl.DateTimeFormat.supportedLocalesOf(l).length > 0; } catch { return false; } };
export const validLocale = (l) => typeof l === "string" && LOCALE.test(l) && supported(l);

// The locale a client's documents are written and formatted in. c: the client; me: your settings.
export function localeOf(c = {}, me = {}) {
  const l = c.locale || me.locale || REGION.en;
  if (l.includes("-")) return l;
  return me.locale?.startsWith(l + "-") ? me.locale : REGION[l] || l;
}
const langOf = (locale) => { const l = String(locale).split("-")[0]; return MESSAGES[l] ? l : "en"; };

// t(locale, key, vars): one message, filled in.
export function t(locale, key, vars = {}) {
  const lang = langOf(locale);
  let m = MESSAGES[lang][key] ?? MESSAGES.en[key];
  if (typeof m === "object") m = m[new Intl.PluralRules(locale, vars.digits ? { minimumFractionDigits: vars.digits } : {}).select(vars.count ?? vars.n)] ?? m.other;
  return m.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? "");
}

// Formatting for one locale, all from Intl.
export function formats(locale) {
  const at = (d) => new Date(String(d).length === 10 ? d + "T12:00" : d);
  const long = new Intl.DateTimeFormat(locale, { dateStyle: "long" });
  const medium = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });
  const dayMonth = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" });
  const hours2 = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return {
    locale,
    long: (d) => long.format(at(d)),
    short: (d) => medium.format(at(d)),
    // Two dates as one span without the year, e.g. "Dec 8 – 9" or "8–9 déc."
    days: (a, b) => (a === b ? dayMonth.format(at(a)) : dayMonth.formatRange(at(a), at(b))),
    dayMonth: (d) => dayMonth.format(at(d)),
    // "November 16", "16 novembre": a day without its year.
    monthDay: (d) => new Intl.DateTimeFormat(locale, { month: "long", day: "numeric" }).format(at(d)),
    weekdayLong: (d) => { const s = new Intl.DateTimeFormat(locale, { weekday: "long", year: "numeric", month: "long", day: "numeric" }).format(at(d)); return s[0].toUpperCase() + s.slice(1); },
    weekdays: () => [5, 6, 7, 8, 9, 10, 11].map((d) => new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2024, 1, d, 12)))), // Monday first
    time: (iso) => new Date(iso).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", hour12: false }),
    money: (n, currency = "CAD") => new Intl.NumberFormat(locale, { style: "currency", currency, currencyDisplay: "narrowSymbol" }).format(n),
    h2: (n) => hours2.format(n),
    percent: (n) => new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 3 }).format(n / 100),
    hours: (n) => t(locale, "hoursCount", { h: hours2.format(n), count: n, digits: 2 }),
    list: (items) => new Intl.ListFormat(locale, { type: "conjunction" }).format(items),
  };
}
