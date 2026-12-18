# Changelog

All notable changes. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions
follow [Semantic Versioning](https://semver.org/). The product was called Workstamp before 0.5.0.

## [Unreleased]

## [0.6.29] - 2026-12-18

## [0.6.28] - 2026-12-18

## [0.6.27] - 2026-12-17

## [0.6.26] - 2026-12-17

## [0.6.25] - 2026-12-17

## [0.6.24] - 2026-12-17

## [0.6.23] - 2026-12-16

## [0.6.22] - 2026-12-16

## [0.6.21] - 2026-12-15

## [0.6.20] - 2026-12-15

## [0.6.19] - 2026-12-15

## [0.6.18] - 2026-12-15

## [0.6.17] - 2026-12-15

## [0.6.16] - 2026-12-15

### Added

- Unpaid time for fixed-fee clients: hours off on a date (8 a full day, 4 a half day), kept on
  the client (`unpaid`, one per date, with an optional note) and never counted as work. Each hour
  is deducted at the fee a year ÷ (52 × the client's `hoursPerWeek`, 40 by default, 1 to 80):
  $192.31 an hour at $400,000. Unbilled, today's amount (never below 0), the status line and
  analytics' earnings and projection count it; a month's deductions never exceed its fee.
- The invoice has a line per unpaid date under its month's fee line ("Unpaid time · Dec 12 ·
  4.00 h", −$769.23; in French and Spanish too), and taxes apply to the subtotal after them. Only
  dates in the invoice's fee lines are deducted. The timesheet shows the unpaid time under the fee.
- The API and the agent add, list and remove unpaid time (`/v1/clients/<name>/unpaid`;
  `add_unpaid_time`, `list_unpaid_time`, `remove_unpaid_time`; `hoursPerWeek` and `unpaid` in
  `update_client`). Unpaid time outside the fee's dates, or for a client billed per hour, is
  refused. An invoice keeps what it deducted: unpaid time changed later for its dates leaves it
  as made and marks it `pending` (in the documents list and on the day) until it is reissued.
  Scheduled delivery deducts it too.
- The app: a fixed-fee client's form has Hours per week and an Unpaid time list (date, hours,
  note; Add and Remove). The documents list marks an invoice Pending until it is reissued. The
  Overview and the Work log never list unpaid time as work. The form guards (round trip,
  structure, phones at 360 and 390 px) cover it; the structural guard now also checks that every
  shown row's fields are saved.

### Fixed

- Docs, Recording: what's recorded and what's never recorded are two lists, so on a phone
  nothing never recorded reads as recorded.
- On phones and tablets every standalone button and link is 44 px tall (small buttons, Copy,
  the work log's View and Invoiced, Table, back links, the terms' and privacy's contents); install
  commands wrap instead of running out of sight; Download previews is no longer cut off.
- Docs tables on phones: the name in each row is bold, above what it is, and no empty row is
  left where the headings were. A long payment link wraps in Settings instead of being cut off.
- On phones: Create documents' checkboxes no longer run over the date, and its rows lose the
  extra space; Overview's chevron stays at the row's edge; "← Settings" and "Analytics →" keep
  their space; a checkbox sits beside the first line of a label that wraps.
- A black-box test holds every site page and app screen to this at 360 and 390 px: no sideways
  scroll or cut-off content, 40 px tap targets, 16 px fields, docs tables as name and description,
  dialogs that fit and nothing under the tab bar.

## [0.6.15] - 2026-12-15

### Added

- Payment details on invoices: your payment methods (Interac e-Transfer and direct deposit in
  Canada; ACH, wire and Zelle in the US; UK bank transfer; IBAN; international wire, a payment
  link such as a Stripe Payment Link, or other text anywhere), offered by your bank's country and
  checked as they come in (routing and IBAN check digits, Canada's institution, transit and
  account lengths). Each client chooses which print on its invoice (none by default): a PAYMENT
  block under the totals, in the invoice's language, a link clickable as "Pay online". The API
  (`/v1/payment`, a client's `paymentMethods`) and the agent's tools (`list_payment_methods`,
  `add_payment_method`, `update_payment_method`, `remove_payment_method`).
- Payment details are locked down: encrypted with a key of their own (AWS KMS) on top of the
  database's encryption, opened only to make a document, shown masked everywhere (•••053) but on
  the invoice's PDF, never synced to computers, never in logs or emails' text, deleted with the
  account. Every change is emailed to you. On the web, changing them needs a sign-in from the
  last 5 minutes.
- The owner is told, by email through the alerts topic: a new account (its first sign-in), a new
  computer (with its OS and plugin version: the helper now sends both when a computer first
  syncs; they aren't kept), Workstub Professional started, renewed, failing to renew or
  cancelled (Stripe's webhook, `POST /api/stripe/webhook`), and once a day the new release
  downloads with the day's new accounts and computers. Publishing never fails or slows a
  request.
- Report a problem: `POST /v1/problems` (signed in, 5 an hour) sends what happened, with the
  account's email to reply to, to Workstub's team. In the app, from the account menu (and the
  site footer's link when signed in); "Include details" adds the app's version, the page, the
  browser and the last error. The agent's `report_problem` tool adds the plugin's version, the
  OS and the last sync error, which `workstub status --json` now shows.

- A client's legal name (optional): printed as the invoice's Bill to name, the client's name when
  there is none. The name stays what the client is called everywhere else. In the client form,
  the API (`legalName`) and the agent's tools.

- Create documents says when the chosen period ends after today ("Ends Dec 31, after today"),
  beside the dates; it doesn't stop you. The API's preview and Make answers, and the agent's
  tools, carry `endsAfterToday: true`, so the agent can say so.

### Changed

- Addresses (yours and each client's) are fields: street, unit, city, province or state, postal
  code and country. They are checked as they come in (Canada's provinces and A1A 1A1 postal codes,
  US states and ZIP codes) and printed in the country's order: "Ottawa ON K1A 0A1",
  "Springfield, IL 62701", with the country's name only when it isn't the other party's. The API
  and the agent's tools take and return `address: {street, unit, city, region, postal, country}`
  and still take text. An address typed before is read into the fields; one that doesn't read
  cleanly is kept and printed as typed.
- The app's Business settings and client form have the address's fields: a country list, the
  province or state as a list for Canada and the US (text elsewhere), and the browser's address
  autofill. An address kept as typed shows "Check this address" with what was found filled in; it
  stays as typed until you change it.
- A made, signed invoice's footer reads "Digitally signed and timestamped · Verify at
  workstub.dev/verify", then the record as before (English, French and Spanish). Previews and
  unsigned invoices don't say it.
- The invoice's money columns name their currency: RATE (USD) and AMOUNT (USD), MONTHLY FEE (CAD)
  and AMOUNT (CAD), in English, French and Spanish.

## [0.6.14] - 2026-12-15

### Fixed

- A browser could keep an old copy of the app's code and miss new features (a phone showed a client
  form without the Billing choice). The app's code is now never kept by the browser.
- A client's Billing is two buttons in sight, Per hour and Fixed fee, instead of a dropdown.

### Added

- Reissue an invoice when some information on it was wrong: Reissue on each invoice in Documents
  (after you confirm, it downloads), `POST /v1/documents/<id>/reissue`, or the agent's
  `reissue_invoice` tool. It's made again with your current settings and the client's details, the
  same number and the same work, with a new proof; the history shows "Reissued" and the day. It is
  never emailed. Resend is unchanged.

### Changed

- Workstub makes two documents, the timesheet and the invoice: the work report is gone (from Make,
  the billing cycle's email, the API, where `make: ["report"]` is a 400, and the agent's tools).
  Reports made before stay listed and still verify. The timesheet gains what the report showed: a
  Source column (Recorded or Added by hand) and the files each session changed. A free account's
  timesheet preview is now a PDF of the timesheet itself, marked PREVIEW.
- Invoices are dry and laid out like a standard invoice: INVOICE with its number, date, due date,
  service period and terms ("Net 30") top right; From and Bill to; the lines under a green header
  row; Hours, Subtotal (only with taxes), each tax and the total due at the right; one discreet
  footer line (where to verify it and the record) on signed invoices only. Gone: "added by hand"
  on lines, session ids, the "8.80 hours at $175.00 an hour" line, the amount due up top and its
  "CAD · Due …" line, the date repeated on a day's later lines, a fee line's dates when they are
  the service period, a tax number already among your registrations, and the records note.
  English, French and Spanish.
- Invoices are summaries, as invoices usually are; the timesheet has the details. Per hour: one
  line for the period (DESCRIPTION, HOURS, RATE, AMOUNT; one per rate), the service period in
  small grey under it, then Hours, Subtotal, taxes and the total due. A fixed fee: its fee lines
  only, no Work section and no Hours row. The line's words are the client's new invoice
  description, for either billing, else "Professional services" in the client's language: the
  `invoiceDescription` field (app, API, agent) replaces `feeDescription`, which is still accepted
  and still read when stored. The timesheet's total is the invoice's subtotal. What an invoice
  bills is unchanged: it still records every entry, for its proof, duplicate protection and
  reissue.
- With Professional, a preview is the document exactly as Make produces it: its invoice number
  (its own when made before, else the next one), dates, wording and footer; only the proof is
  added when it's made. Free previews stay marked PREVIEW and now show the number the invoice
  would get. Previewing never advances the counter. `POST /v1/documents` with `preview: true` no
  longer returns `invoice` (the invoice's words): the app shows the PDF itself.
- The app's invoice preview (Create documents) is the invoice's PDF itself, drawn page by page with
  pdf.js (self-hosted, pinned at 6.5.438), the width of its column on phones and desktops, white in
  either theme. The HTML copy of the invoice, which never quite looked like the PDF, is gone.
- Addresses typed on one line print as a postal address: the street, then "City, Province Postal
  code", then any country. Addresses typed on several lines print as typed.

### Fixed

- Documents' Made date was the UTC day: an invoice made in the evening showed tomorrow's date.

- Your email (or phone, or a registration) could print twice on an invoice: from your business
  email and the account's, the name falling back to the email, your address, or your payment notes.
  Each value now prints once.

## [0.6.13] - 2026-12-15

### Fixed

- With taxes on a client or in your settings, saving that client's rate or your business name saved
  it blank: a tax row's Name and Rate % took the place of those fields.
- A computer's sync could wipe business details, clients' details, edits or work added by hand that
  were set in the app since its last sync (it happened after any `assign`). The account's now stay
  as they are; a computer only adds a client it named.
- App: after you saved your currency or document language, Clients still showed a client without
  its own in Canadian dollars and offered your old language, until Settings was opened again.
  They now follow your settings from the start and as soon as you save.
- App: a tax row with a rate but no name was dropped on Save, and one with a name but no rate was
  saved as 0 %, while the form said "Saved.". Now such a row isn't saved and the form says why; a
  row left blank is still left out.
### Added

- Fixed-fee clients: a client is billed per hour or a fixed fee a year (`feePerYear`, with optional
  `feeFrom`, `feeUntil` and `feeDescription`), in the app (Billing: Per hour or Fixed fee), the API
  and the MCP tools. Its invoice bills a twelfth of the fee per month, prorated by the days it
  covers (one line per month with its share, e.g. 15/30, and the monthly fee), then lists the work
  with dates and hours and no amounts; taxes and total as usual. The timesheet shows the fee under
  its total. The fee is owed with or without recorded work, and a day is never billed twice.
  Unbilled (status line, Overview, Analytics, earnings) is the fee accrued by day in the cycle, less
  days already invoiced.
- API: `POST /v1/documents` with `preview: true` also returns `invoice`, the invoice's words and
  figures as its PDF writes them (business and client details, dated lines with rate and amount,
  taxes, total), without a number.

### Changed

- App, Create documents: the preview is the invoice, laid out like its PDF (your business and the
  client's details, dates and terms, every line with its date, rate and amount, taxes and total);
  on phones each line stacks. PDF downloads the preview's PDF.

## [0.6.12] - 2026-12-14

### Fixed

- A client chosen with `assign` while a sync was running could be lost: the sync wrote back the
  settings it had read before. `assign` now waits for the sync.

### Changed

- Verify page: each check (Workstub's signature, the independent timestamp, the timestamp sealed by
  Workstub) says passed, failed or incomplete; a changed file's details are marked unverified. One
  line says what integrity doesn't show.
- Work report: the hours-by-weekday and billed-vs-recorded charts are gone; the work by day starts
  on the first page. Each entry shows its evidence (session, agent, files changed, time recorded),
  or an "Added by hand" tag; a day's heading never ends a page.
- Invoice and work report: signed ones say where to verify them ("Verify at workstub.dev/verify", a
  link) at the foot of each page, with the record in small print under it. A long invoice keeps its
  totals and payment terms with at least its last line, never alone on a page.
- Timesheet: a green title band with your name, money in the client's currency, wrapped
  descriptions on lightly striped rows, totals that apps recompute on opening (their values kept
  for viewers that don't), landscape printing one page wide with the header row on every page, and
  a Verification sheet (where to check it, the record and each session's record head) in place of
  About.

### Fixed

- Signed timesheets open in LibreOffice: Workstub's proof moved from the zip's comment, which
  LibreOffice can't read past 512 bytes, into the file's first header. Older timesheets still verify.

### Added

- Docs: a page per topic at workstub.dev/docs/… (installation, Claude Code, Codex, first session,
  recording, tasks, clients, status line, documents, CLI, MCP and API, sync, integrity, encrypted
  records, account, troubleshooting, uninstall), with a sidebar, a phone menu and copyable code.
  Old links to /docs#… open the new page.
- Homepage: leads with Claude Code showing Workstub's status line for a client and its task, and
  the real sample invoice, large on phones.
- Sign-in page: a card on wide screens, "Install the plugin instead"; Google's button fits a phone.
- README: product first (status line, install, what you can do, samples, Free and Professional,
  records and verification), with the status line in its current format, a client and its task.
- Privacy: says when sync runs (a session's start and end, and at most once a minute while it runs).

### Changed

- App, Overview: unbilled leads with its own hours; the cycle's billable hours and invoiced
  amounts (per currency) sit apart; invoiced clients and recent documents are compact rows that
  open the work or the document; Analytics is linked from the activity chart.
- App, Work log: on phones the cards are grouped by day under the day's billed hours; the
  desktop table is more compact; a whole row opens its entry (invoiced work stays locked).
- App, Documents: each emailed document says who it went to; Resend shows only once a document
  was emailed; Verify is beside Create documents.
- App, Create documents: three steps (work, documents, preview) with Make under the preview, so
  a phone reads them in order; on a desktop the preview stays in view beside the work.
- App, Settings: on a phone, Settings opens on a list of its sections; each section has a way
  back to it.
- App, Clients and Business settings: leaving with changes not saved asks first; Save can't be
  pressed twice while saving; a whole client row opens the client. An entry edited and not
  saved asks the same.
- App, Analytics: date presets (this month, last month, last 3 months, this year, last 12 months)
  beside the dates, kept with the client filter across Earnings, Time and Clients.
- App: no "Free account" label beside your name or on Account & plan; an account without a plan
  shows just the offer.

## [0.6.11] - 2026-12-14
### Added


### Changed


### Fixed


### Changed

- Each computer keeps only its own clients' data: the clients of its own sessions, its answer
  to "Who is this computer's work for?" and its folders' rules. Other clients' names, settings,
  work added by hand, edits, choices, documents and figures stay on your account only, and a
  computer that holds them drops them at its next sync. The status line on a computer shows only
  its clients. The app, the MCP server and the API still see everything.
- A computer's sync can no longer remove or change clients, work added by hand or edits it
  doesn't hold: only what it held after its last sync is decided by its copy.
- `assign` checks a client's name against your account's clients, read at that moment, so a
  name the account already has isn't added again on this computer.
- A session nobody used (no prompt, no tool call: opened and closed) isn't work: it stays in this
  computer's record but is never sent, listed, imported or described. A discussion with no tool
  call still counts.

## [0.6.10] - 2026-12-14

### Added

- Tasks: as your agent starts each task you give it, it names it in one line for the client
  (`workstub task "<line>"`, `--update` when the task changes). A session can hold several tasks;
  each is its own entry per day, with its own description, hours, invoice line and edits, and the
  status line shows the current one ("Northwind · Fix tax rounding · Today 2 h"). Sessions from
  before keep their entries as they were. Only the task lines are new on the account.

### Changed

- The same minutes are billed once per client: when two sessions for one client run at the same
  time, the time one shares with an earlier one is billed on the earlier one (the entry shows it
  as Shared), so an invoice totals the time worked. Hours you set and invoiced work stay as they are.
- Rounding: each entry is billed its exact time (to 2 decimals), and each client's day rounds to
  the nearest quarter hour on its largest line, so three 7-minute tasks bill 0.25 h, not 0 h. The
  lines add up to the day everywhere (documents, earnings, the status line, the Work log, MCP and
  the API). Hours you set and invoiced work never change.

- Background sync runs at most once a minute while a session runs (was every 15 minutes), so the
  account and the status line keep up. It still sends only sessions whose records changed.

### Fixed

- After a plugin update, the status line no longer shows the old version's cached line: the next
  session start rewrites it (and its script), fetching the figures only when the cache is from
  another version.
- In a session, the status line no longer shows every client's figures when its client has no
  line of its own yet (a cache from before per-client lines): it shows nothing from Workstub, and
  your own status line, if you had one, stays.

## [0.6.9] - 2026-12-14

### Fixed

- The status line on a Mac: it always said Unassigned (a line the Mac's awk can't read), and a
  client with no rate showed every client's figures. It now shows the session's client.

## [0.6.8] - 2026-12-14

### Fixed

- On a Mac, the recorder's secret redaction could garble the text around a token now and then
  (a bug in the Mac's awk): it now gives the same answer every time.

### Changed

- Work log: View instead of Edit, and compact cards on phones (no "Recorded" word or time when it
  says nothing new).
- The app: a Theme choice (Auto, Light, Dark) in Settings, Preferences, for each device; the account
  menu shows your business name instead of your email; the app no longer loads Google Analytics (and
  its Analytics link is gone).
- A session not described yet never says "N tool calls across M files": the app shows no
  description, and documents say "Development work" (in the document's language).
- The status line shows only the current session's client: its hours and amounts. A session with
  no client shows its own unassigned hours; not client work shows no figures. An amount appears only
  when every client with hours in it has a rate.
- Shorter skill descriptions (about half the context per turn), and the summary skill is now part
  of the describe skill (`/workstub:describe`).

### Added

- The MCP server does what the app does: `list_documents` (what was made and when it was
  emailed), `delete_client`, and `hideAmounts` and `keepChats` in `update_settings`. A test fails
  if the app gains an action the MCP tools can't reach.
- Every session that did billable work gets a one-line description of what it did, written by your
  own agent from the session's chat on this computer, instead of "N tool calls across M files".
  After an import the agent describes the imported sessions; a session that ends without one is
  described quietly by your next session's agent. Only the line leaves the computer, as summaries
  always have. A description already written is never replaced.
- `describe` (the next sessions to describe, each with its chat in short), `describe --save` (one
  line per session on stdin) and the describe skill (`/workstub:describe`).
- The app installs as an app on phones and computers (Add to Home Screen, Install app).
- Work on an invoice shows "Invoiced · <number>" in the Work log, linking to its document, and
  can't be edited there or through the API and MCP server (409 "This work is on invoice <number>.").
- The Work log's Status filter: All, Billable (not yet invoiced), Invoiced, Not billable. Also
  `status` on `GET /v1/entries` and `list_entries`; each entry has `invoice` (`{ id, number }` or
  `null`).

### Changed

- A new invoice, its timesheet and its report leave out work already on a different invoice;
  making the same invoice again keeps its own. Create documents says "N sessions already
  invoiced, left out"; the API and MCP answers have `alreadyInvoiced`. Scheduled delivery too.
- A document's `entries` lists only the work on it (billable, more than 0 h).
- Invoiced work stays its invoice's client: a folder rule or a computer's answer no longer moves it.
- The delivery email and the Work log's resend line keep only Resend documents, without
  suggesting edits.
- Who the work is for is answered once per computer, at setup: one client, several, or not client
  work. With one, every session on that computer, imported ones too, is that client's, with no
  question. With several, each session asks. Folders no longer decide.
- `assign --computer <client|several|none>` changes it; only sessions without their own choice move.
  Also on the API (`PUT /v1/computers/<id>`) and the MCP server (`set_computer`).
- Claude Code's status line shows the current session's client: "Northwind · Today 0.5 h │ Dec 8.8 h ·
  US$1,540.00 unbilled". Not client work: today's hours only. Unassigned: every client's, as before.
- A rule for one folder only when you ask for one: `assign --folder <client>`, or `folder: true`
  on `update_entry`. Rules from before keep working.
- The app writes money one way (`$1,234.50 CAD`: symbol, amount, code) and time one way (decimal
  hours, `1.25 h`), recorded time included, on every screen.
- Overview: unbilled earnings and billable hours lead, in a forest-green summary; recorded time,
  work added by hand and today sit under them. Clients ready to bill are listed apart from those
  already invoiced. Sessions to assign and clients without a rate have their own action (Assign,
  Set rate), which opens the assign list or the client's rate. Empty documents lists offer the
  next step.
- Analytics has three views, Earnings, Time and Clients, over one date range and client; only the
  view shown is drawn, and charts are never wider than 720 px. Earnings has one figure per
  currency (per month, then by client when there are several).
- Work log: sessions that ran at the same time say "Overlaps N sessions" and mark them in the list,
  instead of listing session ids (the entry's screen no longer shows its id either); the "auto"
  chip is gone; entries of no time (0.00 h, left off documents) are behind "Show N with no time"
  at the end of the list.
- Shorter page copy: no explanations under the Work log, Clients and Scheduled delivery headings.
- Phones: the summary, rows and tabs are tighter and easier to read; a focused field or linked
  section lands clear of the top bar and the tab bar.

## [0.6.7] - 2026-12-14

### Changed

- Each computer has its own record key, made at its first sync. A second computer syncs at once,
  with no recovery code to enter. A session's record and chat can only be read on the computer that
  recorded it; elsewhere `session` shows its client and hours.
- `key` shows this computer's recovery code, for installing Workstub again on it (`key --use`).
  `key --new` replaces only this computer's key, and deletes only what it sent.
- Computers that shared one key before keep it, and keep working.

### Fixed

- Scheduled delivery numbers its invoice from the account's count, so it can't reuse the number
  of an invoice made in the app before a computer synced.
- `workstub <command> --help` shows the help instead of running the command.

## [0.6.6] - 2026-12-14

### Fixed

- macOS behind a VPN or proxy that inspects secure connections (Cloudflare WARP, company VPNs):
  the helper couldn't reach workstub.dev, so sign-in and sync failed while it was on. It now also
  uses the certificate authorities the Mac's keychains trust.

### Changed

- The app's Overview answers three questions in order: what is unbilled (one large figure per
  currency, never added together), the billable hours and billing cycles, and which clients are
  ready to bill, with Review work and Create invoice. Then one chart of billable hours per day,
  recent documents, and a link to Analytics. A selector shows the last billing cycle instead.
- Analytics (months, weekdays, clients, each cycle's pace) moved to its own page under the
  Overview (`#overview/analytics`; the old `#numbers` leads there).
- Work added by hand is shown apart from recorded time everywhere (app, analytics, the work
  report), never as recorded evidence. Gone: the billed-vs-recorded percentage (it read 8,000%
  with work added by hand) and earnings per recorded hour. A cycle's projection appears only
  after 5 days worked.
- Numbers and dates in the app use one English locale (the browser's English one, else en-CA),
  so a French or German browser no longer mixes formats into English pages; never NaN or
  Infinity.
- The app follows the system's dark mode.
- `GET /v1/earnings` (and the MCP earnings tool) take `period=previous`, and give the hours
  added by hand, a status per client and billable hours per day. `/v1/analytics` gives the hours
  added by hand and no longer `billedShare` or `effectiveRate`.
- Create documents shows work that won't go into the documents (not billable, or 0 h) unchecked.
- The Work log shows the most recent work first.
- The Overview says how many sessions have no client yet, with a link to assign them.
- Setup is offered even when the plugin is installed in the middle of a session (on its first
  message), and the agent asks it first, in one question.
- Documents hold only billable work, so the timesheet and report match the invoice line for
  line: work marked not billable, or of 0 h, is left out. It stays in the record and the app.

## [0.6.5] - 2026-12-14

### Added

- Looking back at past sessions (the review skill): the agent can list sessions
  (`workstub sessions`, with `--grep` over chats with `--chats`), show a session's timeline
  (`workstub session <id>`: active stretches, programs, files, hours per day) and read its chat
  back (`workstub chat <id>`: the last 5 turns, or a search). Sessions from other computers come
  from the account, still encrypted, and are decrypted on this computer.

### Changed

- Active time: a long stretch where the agent is working (a long build or test run between two
  tool calls) now counts, up to 2 hours; pauses on your side still stop counting after 10 minutes.

## [0.6.4] - 2026-12-13

### Added

- Setup offers to keep Workstub updated automatically in Claude Code (`workstub autoupdate --on`
  turns on auto-update for the workstub marketplace in `~/.claude/settings.json`, keeping the
  rest of the file and backing it up first).
- Codex, which can't update plugins by itself: when a newer release is out, the agent says so at
  the start of a session, with the update commands. The helper looks it up on GitHub at most once
  a day, in the background; the recorder never uses the network.

### Changed

- workstub.dev asks before loading Google Analytics only in the EU/EEA, the UK, Switzerland and
  Québec (and wherever the country is unknown); elsewhere it loads unless turned off with the
  "Analytics: on/off" link at the bottom of every page.
- Helpers before 0.6.2 can no longer sign a computer in; they are told to update the plugin.
  Computers they signed in before keep working.

### Fixed

- Sync: a late upload of an older copy of a session (another computer with part of it, or two
  syncs at once) no longer replaces the newer copy on the account. Only one sync runs at a time
  on a computer; a sync that crashed doesn't block the next.

## [0.6.3] - 2026-12-13

### Added

- Numbers in the app (Professional): this billing cycle per client (hours, earned so far, where it
  ends at this pace, per day worked) and any range up to 400 days (hours and earnings per month,
  income and earnings per recorded hour by client, busiest weekdays), as charts and tables.
  `GET /v1/analytics` and the `analytics` MCP tool give the same numbers.
- Per client, "send days early" (0 to 14): the cycle's documents come that many days before it ends.

### Changed

- Delivery is one short email to you per client and cycle, all three documents attached: the
  total in the subject, a few numbers about the work, and a link to change things in the app and
  resend. One billing cycle per client replaces the three per-document schedules.
- The invoice is a standard one: number, issue and due dates, terms, service period, dated lines
  with hours, rate and amount, each tax, the total and how to pay. The timesheet has times,
  amounts, a green header that stays in view, and totals as formulas. The work report starts with
  a page of numbers and charts. The report, the email and the app use the same numbers.

### Removed

- Sending to clients: client copies, cc lists, `send: "client"` and client approvals. Workstub
  emails documents only to you, to check and forward. A client's email stays, on the invoice.

## [0.6.2] - 2026-12-13

0.6.1 was tagged but its release was published without the helper's binaries; 0.6.2 is the
same release.

### Added

- Setup in the first session: until Workstub is set up, the agent offers it at session start
  (sign-in, who the folder's work is for, past sessions, status line); `/workstub:setup` any time.
- One browser sign-in: in Claude Code, the plugin's MCP server takes its token from the helper's
  sign-in (`headersHelper`). Signing the computer out ends it.
- A new client's name close to an existing one ("acme inc" for Acme) is checked before it's added.
- Codex status line: today's and this cycle's hours and earnings in Codex's footer.
- Chat backups: list and delete one or all, through your agent, the account page, the dashboard
  and `/v1`, with or without a plan. Deleting asks for confirmation.

### Changed

- Workstub's folder is the system's place for application data: `~/Library/Application
  Support/Workstub` (macOS), `~/.local/share/workstub` (Linux, `XDG_DATA_HOME`), `%APPDATA%\Workstub`
  (Windows). `~/.workstub` is moved there by the first session or helper run, merged safely if
  both exist; the recovery code file moves from `~/Workstub` into it.
- `npm test` runs in about 6 seconds and before every push.

### Fixed

- Recorder: hook payloads spread over several lines work with macOS's awk.
- Sign-in works behind VPNs and proxies that inspect TLS (the helper trusts the system's
  certificate store and `HTTPS_PROXY`), and a failed request says why.

### Security

- The helper never reads `bunfig.toml` or `.env` from the folder it runs in, and always starts in
  the Workstub folder; Bun is pinned.
- The helper's download is checked against checksums that ship with the plugin, not the
  release's own; releases are reproducible and fail unless they match. Downloads are https-only.
- Client names are never put in the agent's instructions; names with quotes, line breaks or
  control characters are refused and dropped.
- Windows sign-in opens the browser without `cmd.exe`.
- Workstub's folder is readable only by you (0700), keys and sign-in 0600.
- The recovery code is shown only in a terminal; run by the agent, it is saved to a private file.
- `import` from the release binary finds the plugin's hooks.
- The status line strips terminal escapes from the account's figures.
- The recorder strips more secrets (quoted `>`, unclosed heredocs, `/` in URL passwords and AWS
  keys, GitLab, Hugging Face and Slack app tokens).
- The summary skill passes the text on stdin, never through a shell.
- `logout` ends the session on the account too.
- Account: each sign-in can do only its job. An app connected to the MCP server reaches only the
  MCP server; a computer's sign-in syncs and uses the API, but API keys, export, billing,
  deleting the account and signing out everywhere need workstub.dev. Starting over with a new
  record key needs a sign-in within 10 minutes.
- Account: sign out everywhere ends every sign-in and MCP connection; connections are listed
  on the account page and can be removed one by one.
- Sign-ins are signed with their own key, apart from the documents' proof key.
- The API answers only through workstub.dev; workstub.dev sends a strict Content Security Policy
  and refuses to be framed.
- Document timestamps are accepted only from pinned timestamping authorities.

## [0.6.0] - 2026-12-13

### Added

- Free accounts: sync, hours, clients and earnings through your agent and the API, for every
  account.
- Earnings: today and this billing cycle, per client and currency.
- Status line for Claude Code, read from a local cache; never uses the network.
- Import of past sessions from Claude Code and Codex transcripts, marked as imported.
- Native Windows recording and helper, without Git Bash or WSL (Windows PowerShell 5.1+).
- Watermarked document previews on every account; a summary of the work and an upgrade link
  instead of a bare refusal.
- Sign in with Google.
- Record key reset (`key --new`) and saving the recovery code (`key --save`).
- macOS and Windows CI jobs; golden tests holding both recorders to the same bytes.

### Changed

- The plugin's helper replaces the standalone CLI. It is downloaded on first use and checked
  against `SHA256SUMS`; nothing to install on your PATH.
- Documents are made only on the server.
- Workstub Professional: US$19/month, no trial.
- New brand and site.

### Removed

- The standalone CLI and installer.
- The local web app.

### Fixed

- Recorder on macOS: byte-order marks and carriage returns in payloads.
- Recorder: Bearer tokens no longer leak their tail; Codex `apply_patch` records patched files,
  never the patch's lines.

## [0.5.0] - 2026-12-13

### Changed

- Renamed from Workstamp to Workstub (workstub.dev).

## [0.4.0] - 2026-12-13

### Added

- Documents and client emails in English, French and Spanish; per-client terms, contact, cc,
  notes and locale.
- Email documents from the dashboard, your agent and the CLI.
- Client sign-off link with stamped approvals.
- Opt-in encrypted chat backups.
- Download or delete your account any time; data deleted 90 days after a plan ends.

### Changed

- Billing is exact across midnight, time zones and rounding; overlapping sessions are shown.
- Work keeps the day it was recorded on, through travel.

### Security

- MCP tokens stop at once when an account is deleted.

## [0.3.0] - 2026-12-13

### Added

- MCP server with browser sign-in (OAuth).
- `/v1` API with API keys: editable entries, manual entries, settings with taxes, documents for
  any range.
- The dashboard.
- Professional documents carry a hidden proof (Workstub's signature and an RFC 3161 timestamp),
  checkable at `/verify`.

### Changed

- Clients come from you, not folders. Every session syncs; the plugin asks when unsure.

## [0.2.0] - 2026-12-13

### Added

- Encrypted sync with record keys.
- Documents made on the server; daily scheduled delivery.

## [0.1.0] - 2026-12-13

### Added

- Recorder: Claude Code and Codex hooks in POSIX sh and awk, hash-chained records.
- CLI as standalone binaries, downloaded on first use.
- Weekly timesheets, work reports and invoices by email.

[Unreleased]: https://github.com/bureaucrat-ca/workstub/compare/v0.6.4...HEAD
[0.6.4]: https://github.com/bureaucrat-ca/workstub/compare/v0.6.3...v0.6.4
[0.6.3]: https://github.com/bureaucrat-ca/workstub/compare/v0.6.2...v0.6.3
[0.6.2]: https://github.com/bureaucrat-ca/workstub/compare/v0.6.0...v0.6.2
[0.6.0]: https://github.com/bureaucrat-ca/workstub/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/bureaucrat-ca/workstub/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/bureaucrat-ca/workstub/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/bureaucrat-ca/workstub/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/bureaucrat-ca/workstub/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/bureaucrat-ca/workstub/releases/tag/v0.1.0
