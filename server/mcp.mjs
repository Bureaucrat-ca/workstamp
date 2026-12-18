// The remote MCP server at workstub.dev/mcp: the v1 API (lib/api.mjs) on the account's book, as
// tools, for every account. Making documents needs Workstub Professional: without it the answer
// is what the work comes to and the link to upgrade (server/offer.mjs); previews are free. Stateless Streamable HTTP (POST only, JSON answers); the caller signs
// in through server/oauth.mjs and `run` is app.mjs's v1 call for that account.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import * as z from "zod";

const date = z.string().regex(/^\d{4}-\d\d-\d\d$/).describe("YYYY-MM-DD");
const range = { client: z.string().describe("Client name"), from: date, to: date };
const exclude = z.array(z.string()).optional().describe("Entry keys to leave out");
const text = (n) => z.string().max(n).nullable().optional();
// An address: its fields (country: ISO 3166 alpha-2, CA by default; region: a province or state
// code in Canada and the US), or text, read into them (kept as typed when it doesn't parse).
const address = z.union([z.object({
  street: z.string().max(200).optional(), unit: z.string().max(40).optional(), city: z.string().max(100).optional(),
  region: z.string().max(60).optional().describe("Province or territory (Canada) or state (US) code like ON or NY; free elsewhere"),
  postal: z.string().max(20).optional().describe("Postal code: A1A 1A1 in Canada, 12345 or 12345-6789 in the US"),
  country: z.string().length(2).optional().describe("ISO 3166 alpha-2 code like CA, US or FR (default CA)"),
  legacy: z.string().max(400).optional().describe("An address kept as typed, as read back: sent back as it is, it stays"),
}), z.string().max(400)]).nullable().optional().describe("Postal address, printed on the invoice: {street, unit, city, region, postal, country}, or text");
// A payment method's fields (site/ws/paytypes.js), all text; which a kind takes is in its description.
const PAY_FIELDS = {
  label: text(60).describe("The user's own name for it, shown in the app; not printed"),
  email: text(200).describe("etransfer, zelle: the email to send to (or phone)"), phone: text(30).describe("etransfer, zelle: the phone number (or email)"),
  institution: text(3).describe("eft: the 3-digit institution number"), transit: text(5).describe("eft: the 5-digit transit number"),
  routing: text(9).describe("ach, wire: the 9-digit ABA routing number"), sortCode: text(8).describe("uk: the sort code, 12-34-56"),
  account: text(40).describe("eft (7 to 12 digits), ach and wire (4 to 17), uk (8), intlwire (an account number or IBAN)"),
  iban: text(42).describe("iban: the IBAN"), bic: text(11).describe("iban, intlwire: the BIC (SWIFT code), 8 or 11 characters"),
  holder: text(120).describe("eft, ach, uk, iban: the account holder's name"),
  accountType: z.enum(["checking", "savings"]).nullable().optional().describe("ach: checking or savings"),
  bankName: text(120).describe("wire, intlwire: the bank's name"), bankAddress: text(300).describe("intlwire: the bank's address (optional)"),
  url: text(500).describe("link: an https payment link (a Stripe Payment Link or any other), printed as \"Pay online: <url>\""),
  text: text(300).describe("other: what to print, up to 6 lines"),
};
const PAY_KINDS = "etransfer (Interac e-Transfer, Canada: email or phone), eft (direct deposit, Canada: institution, transit, account, holder), ach (US: routing, account, accountType, holder), wire (US: routing, account, bankName), zelle (US: email or phone), uk (UK: sortCode, account, holder), iban (IBAN countries: iban, bic, holder), intlwire (anywhere: bic, account, bankName, bankAddress?), link (anywhere: url), other (anywhere: text)";
const READ = { readOnlyHint: true, openWorldHint: false };
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
const DELETE_ONE = { ...WRITE, destructiveHint: true, idempotentHint: true };

function tools(server, run) {
  const out = (body) => ({ content: [{ type: "text", text: JSON.stringify(body) }] });
  const tool = (name, description, annotations, inputSchema, fn) => server.registerTool(name, { description, annotations, ...(inputSchema ? { inputSchema } : {}) }, async (args) => out(await fn(args)));

  tool("list_clients", "Your clients, with legalName (the invoice's Bill to name), paymentMethods (the ids of the payment methods its invoice prints), address, rate (or a fixed fee a year: feePerYear, feeFrom, feeUntil, hoursPerWeek and unpaid time), maxHours (the most hours billed a cycle), invoiceDescription (the invoice line's words), currency, email, contact, payment terms, notes, locale, billing cycle and when the documents are emailed to the user.", READ, null, () => run("GET", "/v1/clients"));
  tool("update_client", "Add a client or change its details. Fields given are set; null clears one. Payment terms, notes and locale override your settings for this client. Workstub never emails clients: documents go to the user, who forwards them.", WRITE, {
    name: z.string().describe("Client name"),
    email: text(200).describe("The client's billing address, printed on the invoice"),
    legalName: text(200).describe("The client's legal name, printed as the invoice's Bill to name (default: the client's name)"),
    contact: text(120).describe("Who to address (\"Attn\")"), address, taxId: text(60), notes: text(1000).describe("On this client's invoices instead of yours, e.g. a PO number"),
    rate: z.number().min(0).nullable().optional(), currency: z.string().nullable().optional().describe("3-letter code like CAD"),
    paymentTermsDays: z.number().int().min(0).max(365).nullable().optional(),
    locale: z.string().nullable().optional().describe("Like fr-CA, es-MX or en-US: the documents' language (en, fr, es) and date, number and money format"),
    taxes: z.array(z.object({ name: z.string(), rate: z.number().describe("Percent"), number: z.string().optional() })).max(5).nullable().optional(),
    cycle: z.enum(["week", "2weeks", "month", "off"]).nullable().optional().describe("Billing cycle (default month). With Professional, the cycle's timesheet and invoice are emailed to the user at its end; off: not emailed"),
    sendDaysBefore: z.number().int().min(0).max(14).nullable().optional().describe("Email the documents this many days before the cycle's end (default 0), covering work up to then"),
    feePerYear: z.number().min(0).nullable().optional().describe("Bill a fixed fee a year instead of hours (null: per hour). Each invoice bills a twelfth per month, prorated by the days it covers; the work is on the timesheet"),
    feeFrom: date.nullable().optional().describe("The fixed fee's first day"), feeUntil: date.nullable().optional().describe("The fixed fee's last day"),
    invoiceDescription: text(400).describe("The invoice line's words, per hour or fixed fee (default \"Professional services\", in the client's language); the timesheet has the details"),
    hoursPerWeek: z.number().min(1).max(80).nullable().optional().describe("A fixed fee's hours a week (default 40): each unpaid hour is deducted at feePerYear / (52 × hoursPerWeek)"),
    maxHours: z.number().positive().max(10000).nullable().optional().describe("The most hours billed a billing cycle: work past it stays recorded, not billed (over). null: no limit"),
    unpaid: z.array(z.object({ date, hours: z.number().gt(0).max(24), note: z.string().max(200).optional() })).max(400).nullable().optional().describe("A fixed fee's unpaid time, the whole list (one per date; null: none). To add or remove one day, use add_unpaid_time or remove_unpaid_time"),
    feeDescription: text(400).describe("invoiceDescription's old name"),
    paymentMethods: z.array(z.string()).max(10).nullable().optional().describe("The payment methods (ids from list_payment_methods) printed on this client's invoice, in this order; [] or null: none"),
  }, ({ name, ...c }) => run("PUT", `/v1/clients/${encodeURIComponent(name)}`, {}, c));
  // A fixed fee's unpaid time: hours off on a date, deducted from the fee; never work.
  tool("list_unpaid_time", "A fixed-fee client's unpaid time: each date's hours off, note, amount (what it takes off the fee: feePerYear / (52 × hoursPerWeek) an hour, to the cent), and the invoice its date is on ({ id, number } or null). pending: true when that invoice was made before this unpaid time: it stays as made until reissued (reissue_invoice).", READ,
    { client: z.string().describe("Client name") }, ({ client }) => run("GET", `/v1/clients/${encodeURIComponent(client)}/unpaid`));
  tool("add_unpaid_time", "Record unpaid time for a fixed-fee client: hours off on a date, deducted from its fee on the invoice (8 a full day, 4 a half day; \"I took Friday afternoon off unpaid\": that Friday, 4). One per date: a date already there gets these hours. Only inside the fee's dates. Never work hours. Returns it with its amount, and pending: true when its date is on an invoice already made (reissue it to deduct this).", WRITE,
    { client: z.string().describe("Client name"), date, hours: z.number().gt(0).max(24).describe("Hours off that day"), note: z.string().max(200).optional().describe("A few words for the user, never printed on the invoice") },
    ({ client, ...day }) => run("POST", `/v1/clients/${encodeURIComponent(client)}/unpaid`, {}, day));
  tool("remove_unpaid_time", "Remove a fixed-fee client's unpaid time on a date. pending: true when an invoice already made deducted it (reissue it to bill the day again).", { ...WRITE, destructiveHint: true, idempotentHint: true },
    { client: z.string().describe("Client name"), date }, ({ client, date: day }) => run("DELETE", `/v1/clients/${encodeURIComponent(client)}/unpaid/${day}`));
  tool("delete_client", "Delete a client; its work stays in the record.", { ...WRITE, destructiveHint: true },
    { name: z.string() }, ({ name }) => run("DELETE", `/v1/clients/${encodeURIComponent(name)}`));
  tool("get_settings", "Your business details used on invoices.", READ, null, () => run("GET", "/v1/settings"));
  // Payment methods: how invoices say to pay the user. Kept encrypted; only ever shown masked
  // (•••053): the full values are printed on invoices only. Every change emails the user.
  tool("list_payment_methods", "How the user's invoices say to pay them: their payment methods, sensitive values masked (•••053, never shown in full), and country: the default bank country. Each client chooses which print on its invoice (list_clients: paymentMethods).", READ, null, () => run("GET", "/v1/payment"));
  tool("add_payment_method", `Add a way to pay the user, printed on the invoices of the clients that choose it (update_client paymentMethods). Only with values the user gave you. Kinds, by the bank's country (default: the user's address's): ${PAY_KINDS}. The user is emailed about every change. Returns it masked.`, WRITE, {
    type: z.enum(["etransfer", "eft", "ach", "wire", "zelle", "uk", "iban", "intlwire", "link", "other"]),
    country: z.string().length(2).optional().describe("The bank's country, ISO 3166 alpha-2 like CA, US or GB (default: the user's address's)"), ...PAY_FIELDS,
  }, (a) => run("POST", "/v1/payment", {}, a));
  tool("update_payment_method", "Change a payment method: the fields given are set; a field left out (or sent back masked as listed) keeps its value. Its kind and country can't change: remove it and add another. The user is emailed about every change. Returns it masked.", WRITE,
    { id: z.string().describe("From list_payment_methods"), ...PAY_FIELDS }, ({ id, ...a }) => run("PATCH", `/v1/payment/${encodeURIComponent(id)}`, {}, a));
  tool("remove_payment_method", "Remove a payment method, and from every client's choice. Call it first without confirm to see it, ask the user, then again with confirm: true. The user is emailed.", { ...WRITE, destructiveHint: true, idempotentHint: true },
    { id: z.string().describe("From list_payment_methods"), confirm: z.boolean().optional().describe("true only after the user confirmed removing it; without it nothing is removed") }, async ({ id, confirm: yes }) => {
      if (yes) return run("DELETE", `/v1/payment/${encodeURIComponent(id)}`);
      const method = (await run("GET", "/v1/payment")).methods.find((m) => m.id === id);
      if (!method) throw new Error("No such payment method.");
      return { confirm: "Nothing was removed. Ask the user to confirm removing this payment method, then call remove_payment_method again with confirm: true.", method };
    });
  tool("update_settings", "Change business details. Fields given are set; null clears one.", WRITE, {
    name: text(120), address, email: text(200), phone: text(60), notes: text(1000),
    locale: z.string().nullable().optional().describe("Like en-CA or fr: the default for clients without their own"),
    currency: z.string().nullable().optional().describe("3-letter code like CAD"),
    paymentTermsDays: z.number().int().min(0).max(365).nullable().optional(),
    taxes: z.array(z.object({ name: z.string(), rate: z.number().describe("Percent"), number: z.string().optional() })).max(5).nullable().optional(),
    taxIds: z.array(z.object({ name: z.string(), number: z.string() })).max(5).nullable().optional(),
    hideAmounts: z.boolean().optional().describe("Money shows as •••• and earnings amounts are null"),
    keepChats: z.boolean().optional().describe("Professional: keep each new session's chat on the account, encrypted. Only when the user asks"),
  }, (a) => run("PATCH", "/v1/settings", {}, a));
  tool("list_entries", "Work entries in a date range, with your changes applied. Each has a key for update_entry and delete_entry, and client: a name, false (not client work) or null (unassigned), with clientHow: \"you\" (chosen for the session), \"auto\" (its folder's rule), \"computer\" (the answer of the computer that recorded it) or null. device: the computer that recorded it. invoice: the invoice it is on ({ id, number }) or null; invoiced work can't be changed.", READ,
    { from: date, to: date, client: z.string().optional().describe("Only this client, or \"none\" for unassigned work (ask the user who it is for)"),
      status: z.enum(["billable", "invoiced", "not-billable"]).optional().describe("billable: billable, more than 0 h and on no invoice yet; invoiced: on an invoice; not-billable: not billed or 0 h") },
    (a) => run("GET", "/v1/entries", a));
  tool("update_entry", "Change an entry's billed hours, description, billable flag or client. For recorded work, null goes back to what was recorded, and client applies to the whole session.", WRITE, {
    key: z.string(), hours: z.number().min(0).max(24).nullable().optional(), description: text(2000), billable: z.boolean().nullable().optional(),
    client: z.union([z.string(), z.literal(false)]).nullable().optional().describe("Recorded work: a client's name, false for not client work, null to forget the choice. Manual work: a client's name"),
    folder: z.literal(true).optional().describe("With client, for recorded work: also a rule for every session in its folder. Only when the user asks for one"),
  }, ({ key, ...edit }) => run("PATCH", `/v1/entries/${encodeURIComponent(key)}`, {}, edit));
  tool("set_computer", "Who a computer's work is for: its sessions without a choice of their own (or a folder rule) follow it. The computer's id is an entry's device.", WRITE, {
    id: z.string(), client: z.union([z.string(), z.literal(false)]).nullable().describe("A client's name, \"several\" (each session is asked), false for not client work, null for no answer"),
  }, ({ id, client }) => run("PUT", `/v1/computers/${encodeURIComponent(id)}`, {}, { client }));
  tool("add_entry", "Add work by hand for a client.", WRITE,
    { client: z.string(), date, hours: z.number().min(0).max(24), description: z.string().max(2000) },
    (a) => run("POST", "/v1/entries", {}, a));
  tool("delete_entry", "Delete an entry added by hand. Recorded work can't be deleted; set billable false instead.", { ...WRITE, destructiveHint: true },
    { key: z.string() }, ({ key }) => run("DELETE", `/v1/entries/${encodeURIComponent(key)}`));
  tool("earnings", "Today's and this (or the previous) billing cycle's work per client: recorded, billable (the part added by hand is not recorded evidence), unbilled and invoiced hours and amounts, and a status. A fixed-fee client's (billing \"fixed\") unbilled amount is its fee accrued by day in the cycle, less days invoiced. Amounts are per currency, never added across currencies; null without a rate or with amounts hidden.", READ,
    { client: z.string().optional().describe("Only this client"), period: z.enum(["current", "previous"]).optional().describe("The current billing cycle (default) or the one before it") }, (a) => run("GET", "/v1/earnings", a));
  tool("analytics", "Numbers about the user's work in a date range (at most 400 days): this billing cycle per client with a projection to its end, and the range's hours and earnings by month, client and weekday (Monday first). Hours added by hand are billable but not recorded. Earnings are before taxes, per currency, never added across currencies; null without a rate or with amounts hidden.", READ,
    { from: date, to: date, client: z.string().optional().describe("Only this client") }, (a) => run("GET", "/v1/analytics", a));
  // Chat backups (keepChats): any account may list and delete its own, with or without a plan.
  // Deleting can't be undone, so it happens only with confirm: true, after the user said yes.
  const DELETE = { ...WRITE, destructiveHint: true, idempotentHint: true };
  const confirm = z.boolean().optional().describe("true only after the user confirmed this deletion; without it nothing is deleted and the answer says what would be");
  tool("list_chats", "The user's chat backups: each session's chat kept on the account, encrypted (the keepChats setting), with its client (or null), first day with work (null for a session of no time), last event's time and size in bytes, newest first.", READ, null, () => run("GET", "/v1/chats"));
  tool("delete_chat", "Delete one chat backup from the account, now and for good; no computer sends it again. Call it first without confirm to see the chat, ask the user, then again with confirm: true.", DELETE,
    { session: z.string().describe("The chat's session, from list_chats"), confirm }, async ({ session, confirm: yes }) => {
      if (yes) return run("DELETE", `/v1/chats/${encodeURIComponent(session)}`);
      const chat = (await run("GET", "/v1/chats")).chats.find((c) => c.session === session);
      if (!chat) throw new Error("No such chat.");
      return { confirm: "Nothing was deleted. Ask the user to confirm deleting this chat backup (it can't be undone), then call delete_chat again with confirm: true.", chat };
    });
  tool("delete_all_chats", "Delete every chat backup from the account, now and for good; no computer sends them again, and with keepChats on only new sessions' chats are kept. Call it first without confirm to see how many, ask the user, then again with confirm: true.", DELETE,
    { confirm }, async ({ confirm: yes }) => {
      if (yes) return run("DELETE", "/v1/chats");
      const { chats } = await run("GET", "/v1/chats");
      return { confirm: `Nothing was deleted. Ask the user to confirm deleting all ${chats.length} chat backups (it can't be undone), then call delete_all_chats again with confirm: true.`, count: chats.length };
    });

  // Report a problem to Workstub's team (POST /v1/problems): what the app's form sends, with this
  // computer's plugin details instead of the browser's.
  tool("report_problem", "Report a problem with Workstub to its team, only when the user asks to. They reply to the account's email. Before calling it, run the helper's status --json and pass helper.version, helper.os and sync.lastError.message (if any). At most 5 an hour.", { ...WRITE, openWorldHint: true }, {
    what: z.string().min(1).max(5000).describe("What happened, in the user's words"),
    pluginVersion: z.string().max(40).optional().describe("helper.version from status --json"),
    os: z.string().max(40).optional().describe("helper.os from status --json"),
    lastSyncError: z.string().max(500).optional().describe("sync.lastError.message from status --json, if any"),
  }, ({ what, ...details }) => run("POST", "/v1/problems", {}, { what, details }));

  tool("list_documents", "Documents made, newest first, with their invoice number, total, when they were emailed (scheduled: by the billing cycle), for a reissued invoice, reissues: the document it remakes, and pending: true for an invoice whose unpaid time changed since it was made (reissue_invoice deducts it). markedBilled: true for work the user billed without Workstub (mark_billed): no files.", READ, null, () => run("GET", "/v1/documents"));

  tool("mark_billed", "Mark a client's work in a range as billed when the user invoiced it without Workstub: its billable work (and a fixed fee's days) then counts as invoiced and is locked, with no document made and nothing emailed. reference: the user's own invoice number, if they give one. Free on every account.", WRITE, {
    ...range, reference: z.string().max(60).optional().describe("The user's own invoice number or note"),
  }, (a) => run("POST", "/v1/documents/billed", {}, a));
  tool("unmark_billed", "Undo mark_billed: the work is unbilled again. Invoices made with Workstub can't be removed.", DELETE_ONE, {
    id: z.string().describe("Its document id, from list_documents"),
  }, ({ id }) => run("DELETE", `/v1/documents/${encodeURIComponent(id)}`));

  server.registerTool("preview_documents", {
    description: "The lines and totals documents would have, and undescribed: the billed lines with no description yet (an invoice isn't made until each has one: update_entry). Nothing is saved or numbered. files: also each document's file: with Workstub Professional exactly as make_documents would make it (the invoice's number, dates and wording), without the proof; otherwise a PDF marked PREVIEW with the number the invoice would get. To look at, not to send. endsAfterToday: true when the range ends after today (not over yet): tell the user. Free on every account.",
    annotations: READ,
    inputSchema: { ...range, exclude, make: z.array(z.enum(["timesheet", "invoice"])).min(1).optional().describe("Default: both"), files: z.boolean().optional() },
  }, async ({ files: withFiles, ...a }) => {
    const body = await run("POST", "/v1/documents", {}, { ...a, preview: withFiles ? "files" : true });
    if (!withFiles) return out(body);
    const { files, ...summary } = body;
    return { content: [{ type: "text", text: JSON.stringify(summary) }, ...files.map((f) => ({ type: "resource", resource: { uri: `workstub://previews/${encodeURIComponent(f.name)}`, mimeType: f.type, blob: f.data } }))] };
  });

  server.registerTool("make_documents", {
    description: "Make the timesheet (.xlsx) and invoice (PDF) for a client and range, with Workstub's proof. Invoices get the next number; made again for the same client and dates, an invoice keeps its number. Work already on a different invoice is left out of all three; alreadyInvoiced says how many entries; endsAfterToday: true when the range ends after today (not over yet): tell the user. Returns the summary and the files. send: \"me\" also emails them to the user (never to the client: the user forwards them). Needs Workstub Professional: without it, the error is a message for the user with what the work comes to and the link to upgrade; show it to them as it is.",
    annotations: { ...WRITE, openWorldHint: true },
    inputSchema: {
      ...range, exclude, make: z.array(z.enum(["timesheet", "invoice"])).min(1).optional().describe("Default: both"),
      send: z.enum(["me"]).optional().describe("Also email them to the user's own address, with the total and a few numbers"),
    },
  }, async (a) => {
    const { document, alreadyInvoiced, endsAfterToday, files } = await run("POST", "/v1/documents", {}, a);
    return {
      content: [
        { type: "text", text: JSON.stringify({ ...document, alreadyInvoiced, ...(endsAfterToday ? { endsAfterToday } : {}) }) },
        ...files.map((f) => ({ type: "resource", resource: { uri: `workstub://documents/${document.id}/${encodeURIComponent(f.name)}`, mimeType: f.type, blob: f.data } })),
      ],
    };
  });

  server.registerTool("reissue_invoice", {
    description: "Reissue an invoice when some of its information was wrong: make it again with the current settings and client details (a fixed fee's current unpaid time too), the same invoice number and the same work, with Workstub's proof. The documents list shows it as reissued (reissues: the id it remakes). It is not emailed to anyone. Returns the document and the invoice's files. Needs Workstub Professional.",
    annotations: { ...WRITE, idempotentHint: false },
    inputSchema: { id: z.string().describe("The invoice's document id, from list_documents") },
  }, async ({ id }) => {
    const { document, files } = await run("POST", `/v1/documents/${encodeURIComponent(id)}/reissue`);
    return {
      content: [
        { type: "text", text: JSON.stringify(document) },
        ...files.map((f) => ({ type: "resource", resource: { uri: `workstub://documents/${document.id}/${encodeURIComponent(f.name)}`, mimeType: f.type, blob: f.data } })),
      ],
    };
  });
}

// One request, one server: nothing is kept between calls.
export async function mcpResponse(req, run) {
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32000, message: "This server is stateless: send JSON-RPC requests with POST." } }), { status: 405, headers: { Allow: "POST", "Content-Type": "application/json" } });
  }
  const server = new McpServer({ name: "workstub", version: "1.0.0", websiteUrl: "https://workstub.dev" }, { instructions: "Workstub: your recorded coding work, ready to invoice. Dates are YYYY-MM-DD in the account's time zone." });
  tools(server, run);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  try { return await transport.handleRequest(req); } finally { await server.close(); }
}
