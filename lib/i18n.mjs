// What the client sees, in their language: the documents (invoice, work report, timesheet) and
// the email that brings them. One table of messages per language; numbers, money, dates, lists
// and plurals come from Intl, formatted for the client's locale.
//
// A client's locale (e.g. "fr-CA") falls back to your settings' locale, then to en-CA. Its
// language picks the messages (English for languages not below); the whole locale picks the
// formatting. A bare language ("fr") takes your settings' region when it matches, else REGION.
// The app, the CLI and your own emails stay in English.

const REGION = { en: "en-CA", fr: "fr-CA", es: "es-ES" };

// A message is text with {vars}, or { one, other, ... } chosen by Intl.PluralRules on vars.n.
const MESSAGES = {
  en: {
    invoice: "Invoice", number: "No. {n}", issued: "Issued {date}", due: "Due {date}", billedTo: "Billed to", attn: "Attn: {name}", taxId: "Tax ID {id}",
    work: "Work", hours: "Hours", amount: "Amount", subtotal: "Subtotal", totalDue: "Total due, {currency}",
    hoursCount: { one: "{h} hour", other: "{h} hours" }, hoursAt: "{hours} at {rate} an hour", workFrom: "Work from {from} to {to}", span: "{from} to {to}",
    sessions: { one: "{n} recorded session", other: "{n} recorded sessions" }, byHand: " and work added by hand",
    invoiceFooter: "Backed by {sessions}{byHand}, record {root}. The records show when work happened and which files it touched; they don't show the work was correct or that all work was recorded.",
    invoiceFor: "Invoice for {client}",
    report: "Work report", reportTitle: "Work report: {client}", whatWasDone: "What was done",
    pieces: { one: "{n} piece of work", other: "{n} pieces of work" }, days: { one: "{n} day", other: "{n} days" }, reportSummary: "{pieces} over {days}, {hours}.",
    files: { one: "{n} file changed", other: "{n} files changed" },
    toolCalls: { one: "{n} tool call", other: "{n} tool calls" }, acrossFiles: { one: "{n} file", other: "{n} files" }, workDone: "{calls} across {files}",
    reportFooter: "From coding sessions recorded by Workstamp, record {root}. Hours are billable hours: recorded active time, rounded to the quarter hour, as reviewed by the contractor.",
    timesheet: "Timesheet", about: "About", date: "Date", start: "Start", end: "End", session: "Session", agent: "Agent", recordedH: "Recorded h", billableH: "Billable h", rate: "Rate", total: "Total",
    client: "Client", period: "Period", entries: "Entries", billableHours: "Billable hours", record: "Record",
    aboutRecorded: "Recorded hours are active time in coding sessions: pauses over 10 minutes aren't counted.",
    aboutBillable: "Billable hours start as recorded time rounded to the quarter hour; the contractor may change them.",
    hello: "Hello,", helloName: "Hello {name},", attached: "Attached: {items}.", docFor: "{the} for {period}", range: "{from} to {to}", subject: "{from}: {docs}, {period}", yourContractor: "Your contractor",
    "doc.timesheet": "timesheet", "doc.report": "work report", "doc.invoice": "invoice",
    "the.timesheet": "the timesheet", "the.report": "the work report", "the.invoice": "the invoice",
    // The client's approval page (site/approve.html) and the link to it in their email.
    approveLink: "Review and approve: {url}", "approve.title": "Review and approve", "approve.intro": "{from} sent you these documents.", "approve.from": "From",
    "approve.documents": "Documents", "approve.approve": "Approve", "approve.by": "Your name (optional)", "approve.question": "Ask a question", "approve.message": "Your question", "approve.send": "Send",
    "approve.approvedOn": "Approved on {date}{by}.", "approve.byName": " by {name}", "approve.asked": "Your question was sent to {from}. They will reply by email.",
    "approve.note": "Approving tells {from} you accept these documents. Workstamp records it with the time.",
    "approve.expired": "This link has expired. Ask {from} for a new one.", "approve.invalid": "This link isn't valid. Check that it was copied whole.", "approve.gone": "These documents are no longer available.",
  },
  fr: {
    invoice: "Facture", number: "N° {n}", issued: "Émise le {date}", due: "Échéance le {date}", billedTo: "Facturé à", attn: "À l’attention de : {name}", taxId: "Numéro de taxe {id}",
    work: "Travaux", hours: "Heures", amount: "Montant", subtotal: "Sous-total", totalDue: "Total à payer, {currency}",
    hoursCount: { one: "{h} heure", other: "{h} heures" }, hoursAt: "{hours} à {rate} l’heure", workFrom: "Travaux du {from} au {to}", span: "Du {from} au {to}",
    sessions: { one: "{n} session enregistrée", other: "{n} sessions enregistrées" }, byHand: " et du travail ajouté à la main",
    invoiceFooter: "Appuyée par {sessions}{byHand}, registre {root}. Les registres montrent quand le travail a eu lieu et quels fichiers il a touchés ; ils ne montrent pas que le travail est correct ni que tout le travail a été enregistré.",
    invoiceFor: "Facture pour {client}",
    report: "Rapport de travail", reportTitle: "Rapport de travail : {client}", whatWasDone: "Travail effectué",
    pieces: { one: "{n} tâche", other: "{n} tâches" }, days: { one: "{n} jour", other: "{n} jours" }, reportSummary: "{pieces} sur {days}, {hours}.",
    files: { one: "{n} fichier modifié", other: "{n} fichiers modifiés" },
    toolCalls: { one: "{n} appel d’outil", other: "{n} appels d’outils" }, acrossFiles: { one: "{n} fichier", other: "{n} fichiers" }, workDone: "{calls} sur {files}",
    reportFooter: "D’après les sessions de programmation enregistrées par Workstamp, registre {root}. Les heures sont des heures facturables : temps actif enregistré, arrondi au quart d’heure, tel que revu par le prestataire.",
    timesheet: "Feuille de temps", about: "À propos", date: "Date", start: "Début", end: "Fin", session: "Session", agent: "Agent", recordedH: "H enregistrées", billableH: "H facturables", rate: "Taux", total: "Total",
    client: "Client", period: "Période", entries: "Entrées", billableHours: "Heures facturables", record: "Registre",
    aboutRecorded: "Les heures enregistrées sont le temps actif des sessions de programmation : les pauses de plus de 10 minutes ne sont pas comptées.",
    aboutBillable: "Les heures facturables sont d’abord le temps enregistré arrondi au quart d’heure ; le prestataire peut les modifier.",
    hello: "Bonjour,", helloName: "Bonjour {name},", attached: "Veuillez trouver ci-joint {items}.", docFor: "{the} {period}", range: "du {from} au {to}", subject: "{from} : {docs}, {period}", yourContractor: "Votre prestataire",
    "doc.timesheet": "feuille de temps", "doc.report": "rapport de travail", "doc.invoice": "facture",
    "the.timesheet": "la feuille de temps", "the.report": "le rapport de travail", "the.invoice": "la facture",
    approveLink: "Vérifier et approuver : {url}", "approve.title": "Vérifier et approuver", "approve.intro": "{from} vous a envoyé ces documents.", "approve.from": "De",
    "approve.documents": "Documents", "approve.approve": "Approuver", "approve.by": "Votre nom (facultatif)", "approve.question": "Poser une question", "approve.message": "Votre question", "approve.send": "Envoyer",
    "approve.approvedOn": "Approuvé le {date}{by}.", "approve.byName": " par {name}", "approve.asked": "Votre question a été envoyée à {from}. La réponse vous parviendra par courriel.",
    "approve.note": "En approuvant, vous indiquez à {from} que vous acceptez ces documents. Workstamp l’enregistre avec l’heure.",
    "approve.expired": "Ce lien a expiré. Demandez-en un nouveau à {from}.", "approve.invalid": "Ce lien n’est pas valide. Vérifiez qu’il a été copié en entier.", "approve.gone": "Ces documents ne sont plus disponibles.",
  },
  es: {
    invoice: "Factura", number: "N.º {n}", issued: "Emitida el {date}", due: "Vence el {date}", billedTo: "Facturado a", attn: "A la atención de {name}", taxId: "Número fiscal {id}",
    work: "Trabajo", hours: "Horas", amount: "Importe", subtotal: "Subtotal", totalDue: "Total a pagar, {currency}",
    hoursCount: { one: "{h} hora", other: "{h} horas" }, hoursAt: "{hours} a {rate} la hora", workFrom: "Trabajo del {from} al {to}", span: "Del {from} al {to}",
    sessions: { one: "{n} sesión registrada", other: "{n} sesiones registradas" }, byHand: " y trabajo añadido a mano",
    invoiceFooter: "Respaldada por {sessions}{byHand}, registro {root}. Los registros muestran cuándo se hizo el trabajo y qué archivos tocó; no muestran que el trabajo sea correcto ni que se haya registrado todo el trabajo.",
    invoiceFor: "Factura para {client}",
    report: "Informe de trabajo", reportTitle: "Informe de trabajo: {client}", whatWasDone: "Trabajo realizado",
    pieces: { one: "{n} trabajo", other: "{n} trabajos" }, days: { one: "{n} día", other: "{n} días" }, reportSummary: "{pieces} en {days}, {hours}.",
    files: { one: "{n} archivo modificado", other: "{n} archivos modificados" },
    toolCalls: { one: "{n} llamada a herramientas", other: "{n} llamadas a herramientas" }, acrossFiles: { one: "{n} archivo", other: "{n} archivos" }, workDone: "{calls} en {files}",
    reportFooter: "Según las sesiones de programación registradas por Workstamp, registro {root}. Las horas son horas facturables: tiempo activo registrado, redondeado al cuarto de hora, revisado por el contratista.",
    timesheet: "Hoja de horas", about: "Acerca de", date: "Fecha", start: "Inicio", end: "Fin", session: "Sesión", agent: "Agente", recordedH: "H registradas", billableH: "H facturables", rate: "Tarifa", total: "Total",
    client: "Cliente", period: "Período", entries: "Registros", billableHours: "Horas facturables", record: "Registro",
    aboutRecorded: "Las horas registradas son el tiempo activo de las sesiones de programación: no se cuentan las pausas de más de 10 minutos.",
    aboutBillable: "Las horas facturables parten del tiempo registrado redondeado al cuarto de hora; el contratista puede cambiarlas.",
    hello: "Hola:", helloName: "Hola, {name}:", attached: "Le adjunto {items}.", docFor: "{the} {period}", range: "del {from} al {to}", subject: "{from}: {docs}, {period}", yourContractor: "Su contratista",
    "doc.timesheet": "hoja de horas", "doc.report": "informe de trabajo", "doc.invoice": "factura",
    "the.timesheet": "la hoja de horas", "the.report": "el informe de trabajo", "the.invoice": "la factura",
    approveLink: "Revisar y aprobar: {url}", "approve.title": "Revisar y aprobar", "approve.intro": "{from} le ha enviado estos documentos.", "approve.from": "De",
    "approve.documents": "Documentos", "approve.approve": "Aprobar", "approve.by": "Su nombre (opcional)", "approve.question": "Hacer una pregunta", "approve.message": "Su pregunta", "approve.send": "Enviar",
    "approve.approvedOn": "Aprobado el {date}{by}.", "approve.byName": " por {name}", "approve.asked": "Su pregunta se envió a {from}. Le responderá por correo electrónico.",
    "approve.note": "Al aprobar, le indica a {from} que acepta estos documentos. Workstamp lo registra con la hora.",
    "approve.expired": "Este enlace ha caducado. Pida uno nuevo a {from}.", "approve.invalid": "Este enlace no es válido. Compruebe que se copió completo.", "approve.gone": "Estos documentos ya no están disponibles.",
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
    time: (iso) => new Date(iso).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", hour12: false }),
    money: (n, currency = "CAD") => new Intl.NumberFormat(locale, { style: "currency", currency, currencyDisplay: "narrowSymbol" }).format(n),
    h2: (n) => hours2.format(n),
    percent: (n) => new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 3 }).format(n / 100),
    hours: (n) => t(locale, "hoursCount", { h: hours2.format(n), count: n, digits: 2 }),
    list: (items) => new Intl.ListFormat(locale, { type: "conjunction" }).format(items),
  };
}
