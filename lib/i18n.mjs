// What the client sees, in their language: the documents (invoice, work report, timesheet). One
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
    invoice: "Invoice", billedTo: "Billed to", attn: "Attn: {name}", taxId: "Tax ID {id}",
    work: "Work", hours: "Hours", amount: "Amount", subtotal: "Subtotal",
    hoursCount: { one: "{h} hour", other: "{h} hours" }, hoursAt: "{hours} at {rate} an hour", workFrom: "Work from {from} to {to}", span: "{from} to {to}",
    sessions: { one: "{n} recorded session", other: "{n} recorded sessions" }, byHand: " and work added by hand",
    invoiceFooter: "Backed by {sessions}{byHand}, record {root}. The records show when work happened and which files it touched; they don't show the work was correct or that all work was recorded.",
    invoiceFor: "Invoice for {client}",
    report: "Work report", reportTitle: "Work report: {client}",
    files: { one: "{n} file changed", other: "{n} files changed" },
    toolCalls: { one: "{n} tool call", other: "{n} tool calls" }, acrossFiles: { one: "{n} file", other: "{n} files" }, workDone: "{calls} across {files}",
    reportFooter: "From coding sessions recorded by Workstub, record {root}. Hours are billable hours: recorded active time, rounded to the quarter hour, as reviewed by the contractor.",
    timesheet: "Timesheet", about: "About", date: "Date", start: "Start", end: "End", session: "Session", agent: "Agent", recordedH: "Recorded h", billableH: "Billable h", rate: "Rate", total: "Total",
    client: "Client", period: "Period", record: "Record",
    aboutRecorded: "Recorded hours are active time in coding sessions: pauses over 10 minutes aren't counted.",
    aboutBillable: "Billable hours start as recorded time rounded to the quarter hour; the contractor may change them.",
    range: "{from} to {to}",
    from: "From", currency: "Currency", invoiceNo: "Invoice no.", issueDate: "Issue date", dueDate: "Due date", terms: "Payment terms", termsDays: { one: "{n} day", other: "{n} days" }, onReceipt: "On receipt",
    servicePeriod: "Service period", description: "Description", amountDue: "Amount due", dueOn: "Due {date}", totalDueIn: "Total due ({currency})", payment: "Payment", page: "Page {n} of {count}",
    sessionsLabel: "Sessions", daysWorked: "Days worked", avgPerDay: "Average per day worked", longestDay: "Longest day", recordedLabel: "Recorded", billedLabel: "Billed", beforeTaxes: "before taxes",
    billedVsRecorded: "Billed vs recorded", hoursPerDay: "Hours per day", byWeekday: "Hours by weekday", workByDay: "Work by day", notBilled: "not billed", addedByHand: "added by hand", addedByHandLabel: "Added by hand",
  },
  fr: {
    invoice: "Facture", billedTo: "Facturé à", attn: "À l’attention de : {name}", taxId: "Numéro de taxe {id}",
    work: "Travaux", hours: "Heures", amount: "Montant", subtotal: "Sous-total",
    hoursCount: { one: "{h} heure", other: "{h} heures" }, hoursAt: "{hours} à {rate} l’heure", workFrom: "Travaux du {from} au {to}", span: "Du {from} au {to}",
    sessions: { one: "{n} session enregistrée", other: "{n} sessions enregistrées" }, byHand: " et du travail ajouté à la main",
    invoiceFooter: "Appuyée par {sessions}{byHand}, registre {root}. Les registres montrent quand le travail a eu lieu et quels fichiers il a touchés ; ils ne montrent pas que le travail est correct ni que tout le travail a été enregistré.",
    invoiceFor: "Facture pour {client}",
    report: "Rapport de travail", reportTitle: "Rapport de travail : {client}",
    files: { one: "{n} fichier modifié", other: "{n} fichiers modifiés" },
    toolCalls: { one: "{n} appel d’outil", other: "{n} appels d’outils" }, acrossFiles: { one: "{n} fichier", other: "{n} fichiers" }, workDone: "{calls} sur {files}",
    reportFooter: "D’après les sessions de programmation enregistrées par Workstub, registre {root}. Les heures sont des heures facturables : temps actif enregistré, arrondi au quart d’heure, tel que revu par le prestataire.",
    timesheet: "Feuille de temps", about: "À propos", date: "Date", start: "Début", end: "Fin", session: "Session", agent: "Agent", recordedH: "H enregistrées", billableH: "H facturables", rate: "Taux", total: "Total",
    client: "Client", period: "Période", record: "Registre",
    aboutRecorded: "Les heures enregistrées sont le temps actif des sessions de programmation : les pauses de plus de 10 minutes ne sont pas comptées.",
    aboutBillable: "Les heures facturables sont d’abord le temps enregistré arrondi au quart d’heure ; le prestataire peut les modifier.",
    range: "du {from} au {to}",
    from: "De", currency: "Devise", invoiceNo: "Facture n°", issueDate: "Date d’émission", dueDate: "Date d’échéance", terms: "Conditions de paiement", termsDays: { one: "{n} jour", other: "{n} jours" }, onReceipt: "À réception",
    servicePeriod: "Période de service", description: "Description", amountDue: "Montant dû", dueOn: "Échéance le {date}", totalDueIn: "Total à payer ({currency})", payment: "Paiement", page: "Page {n} sur {count}",
    sessionsLabel: "Sessions", daysWorked: "Jours travaillés", avgPerDay: "Moyenne par jour travaillé", longestDay: "Journée la plus longue", recordedLabel: "Enregistré", billedLabel: "Facturé", beforeTaxes: "avant taxes",
    billedVsRecorded: "Facturé et enregistré", hoursPerDay: "Heures par jour", byWeekday: "Heures par jour de semaine", workByDay: "Travail par jour", notBilled: "non facturé", addedByHand: "ajouté à la main", addedByHandLabel: "Ajouté à la main",
  },
  es: {
    invoice: "Factura", billedTo: "Facturado a", attn: "A la atención de {name}", taxId: "Número fiscal {id}",
    work: "Trabajo", hours: "Horas", amount: "Importe", subtotal: "Subtotal",
    hoursCount: { one: "{h} hora", other: "{h} horas" }, hoursAt: "{hours} a {rate} la hora", workFrom: "Trabajo del {from} al {to}", span: "Del {from} al {to}",
    sessions: { one: "{n} sesión registrada", other: "{n} sesiones registradas" }, byHand: " y trabajo añadido a mano",
    invoiceFooter: "Respaldada por {sessions}{byHand}, registro {root}. Los registros muestran cuándo se hizo el trabajo y qué archivos tocó; no muestran que el trabajo sea correcto ni que se haya registrado todo el trabajo.",
    invoiceFor: "Factura para {client}",
    report: "Informe de trabajo", reportTitle: "Informe de trabajo: {client}",
    files: { one: "{n} archivo modificado", other: "{n} archivos modificados" },
    toolCalls: { one: "{n} llamada a herramientas", other: "{n} llamadas a herramientas" }, acrossFiles: { one: "{n} archivo", other: "{n} archivos" }, workDone: "{calls} en {files}",
    reportFooter: "Según las sesiones de programación registradas por Workstub, registro {root}. Las horas son horas facturables: tiempo activo registrado, redondeado al cuarto de hora, revisado por el contratista.",
    timesheet: "Hoja de horas", about: "Acerca de", date: "Fecha", start: "Inicio", end: "Fin", session: "Sesión", agent: "Agente", recordedH: "H registradas", billableH: "H facturables", rate: "Tarifa", total: "Total",
    client: "Cliente", period: "Período", record: "Registro",
    aboutRecorded: "Las horas registradas son el tiempo activo de las sesiones de programación: no se cuentan las pausas de más de 10 minutos.",
    aboutBillable: "Las horas facturables parten del tiempo registrado redondeado al cuarto de hora; el contratista puede cambiarlas.",
    range: "del {from} al {to}",
    from: "De", currency: "Moneda", invoiceNo: "Factura n.º", issueDate: "Fecha de emisión", dueDate: "Fecha de vencimiento", terms: "Condiciones de pago", termsDays: { one: "{n} día", other: "{n} días" }, onReceipt: "Al recibirla",
    servicePeriod: "Período del servicio", description: "Descripción", amountDue: "Importe a pagar", dueOn: "Vence el {date}", totalDueIn: "Total a pagar ({currency})", payment: "Pago", page: "Página {n} de {count}",
    sessionsLabel: "Sesiones", daysWorked: "Días trabajados", avgPerDay: "Promedio por día trabajado", longestDay: "Día más largo", recordedLabel: "Registrado", billedLabel: "Facturado", beforeTaxes: "antes de impuestos",
    billedVsRecorded: "Facturado y registrado", hoursPerDay: "Horas por día", byWeekday: "Horas por día de la semana", workByDay: "Trabajo por día", notBilled: "no facturado", addedByHand: "añadido a mano", addedByHandLabel: "Añadido a mano",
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
