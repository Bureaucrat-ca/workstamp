# API

The /v1 HTTP API works on every account, free or Professional. It reads and changes the account's
settings, clients, entries, earnings, chat backups and documents. The app, the
[MCP server](mcp.md) and the plugin use the same router (`lib/api.mjs`).

Base URL: `https://workstub.dev/v1`

JSON in, JSON out. Send `Content-Type: application/json` with a body.

## Authentication

Send a token as a Bearer header:

```
Authorization: Bearer wsk_3f9a2c1b7d4e_Xq2…
```

| Token | How you get it | Lifetime |
|---|---|---|
| API key `wsk_<12 hex>_<secret>` | Account page (workstub.dev/account), or `POST /api/apikeys` | Until deleted |
| Session token | Signing in on the site, or `POST /api/login` then `POST /api/login/verify` | 90 days |
| MCP access token | The MCP server's OAuth sign-in ([mcp.md](mcp.md#authentication)) | 1 hour |
| Plan token | `GET /api/plan` (Professional) | The plan's period plus 3 days |

Use an API key for scripts. The secret is shown once; only its hash is kept.

### API keys

These endpoints need a session token. An API key can't make or list keys.

| Method and path | Body | Response |
|---|---|---|
| `GET /api/apikeys` | | `{ "keys": [ { "id", "name", "created" } ] }` |
| `POST /api/apikeys` | `{ "name"? }` (up to 60 characters, default "API key") | `{ "id", "name", "created", "key" }` |
| `DELETE /api/apikeys/<id>` | | `{ "deleted": "<id>" }`, or `404` |

At most 10 keys per account (`400` "You have 10 keys already. Delete one first."). A deleted key
stops working at once.

### Session token by email code

| Method and path | Body | Response |
|---|---|---|
| `POST /api/login` | `{ "email" }` | `{ "sent": true }`; emails a 6-digit code, valid 15 minutes |
| `POST /api/login/verify` | `{ "email", "code" }` | `{ "session" }` |

Limits: 5 codes an hour per address, 20 an hour per IP address, 5 wrong tries per code.

## Limits

| Limit | Value | Error |
|---|---|---|
| Requests | 2000 a day per account, shared by /v1 and the MCP server; sync apart, 20,000; the day starts at 00:00 UTC | `429` |
| Request body | 5 MB | `413` "Too large." |
| Documents sent by email (`send`) | 50 a day per account | `429` |
| Account record (settings, clients, edits, manual entries, documents list) | about 350 KB of JSON | `400` "This account's settings are too large." |
| Encrypted records (uploaded by sync, not /v1) | 1 GB per account | `413` on sync |
| Kept documents list | newest 500 | |

## Errors

Every error is `{ "error": "<message>" }`.

| Status | When |
|---|---|
| `400` | Bad input: unknown field, wrong type, value out of range, invalid JSON. The message names the field. |
| `401` | No token, invalid or expired token, invalid API key, or the account was deleted |
| `402` | `POST /v1/documents` without Workstub Professional (not for previews) |
| `404` | No such client, entry, chat or endpoint |
| `409` | Not allowed in this state (see each endpoint) |
| `413` | Request body over 5 MB |
| `429` | "Too many attempts. Try again later." |
| `500` | "Something went wrong on our side." |

## Dates and times

- Dates are `YYYY-MM-DD`. Ranges include both ends.
- Days are in the account's time zone: the zone of the computer that last synced its settings.
  Without one, the server's zone (UTC).
- Timestamps (`made`, `start`, `end`, `sent.at`, `created`) are ISO 8601 in UTC.
- Hours are decimal hours. Money is a number in the client's currency (`subtotal`, `total`,
  `amount`).
- Path segments (client names, entry keys, sessions) must be URL-encoded. Entry keys contain `|`
  (`%7C`).

## Settings

### GET /v1/settings

Your business details.

```json
{
  "name": "Lena Ortiz",
  "address": { "street": "100 Main St", "unit": "Suite 4", "city": "Toronto", "region": "ON", "postal": "M5V 1A1", "country": "CA" },
  "email": "lena@example.com",
  "phone": "+1 416 555 0100",
  "taxIds": [{ "name": "GST/HST", "number": "123456789RT0001" }],
  "currency": "CAD",
  "paymentTermsDays": 30,
  "taxes": [{ "name": "HST", "rate": 13, "number": "123456789RT0001" }],
  "notes": "Thank you.",
  "locale": "en-CA",
  "keepChats": false,
  "hideAmounts": false
}
```

Only fields that were set are present.

### PATCH /v1/settings

Sets the fields given; `null` clears one. Returns the settings.

| Field | Type | Rules |
|---|---|---|
| `name` | string | up to 120; needed before making an invoice |
| `address` | object or string | a postal address; see [Addresses](#addresses) |
| `email` | string | up to 200 |
| `phone` | string | up to 60 |
| `taxIds` | `{name, number}[]` | up to 5; name up to 40, number up to 60 |
| `currency` | string | 3 capital letters, like `CAD`; default `CAD` |
| `paymentTermsDays` | number | 0 to 365 |
| `taxes` | `{name, rate, number?}[]` | up to 5; name up to 40, rate 0 to 100 (percent), number up to 60 |
| `notes` | string | up to 1000; shown on invoices |
| `locale` | string | like `en-CA`, `fr-CA`, `es-MX`, `fr` |
| `keepChats` | boolean | Professional's sync also keeps each session's chat, encrypted. `false` stops new uploads. |
| `hideAmounts` | boolean | money shows as `••••` in the app and status line, and is `null` in `/v1/earnings` |

### Addresses

Your address and each client's are fields, printed on the invoice in the country's standard order
("Ottawa ON K1A 0A1" in Canada, "Springfield, IL 62701" in the US), with the country's name only
when it isn't the other party's.

| Field | Rules |
|---|---|
| `street` | needed; up to 200 |
| `unit` | optional; up to 40, like `Suite 4` or `4` |
| `city` | needed; up to 100 |
| `region` | Canada: a province or territory code (`ON`, `QC`, ...); US: a state code or `DC`; elsewhere optional, up to 60 |
| `postal` | Canada: `A1A 1A1` (stored upper case, one space); US: `12345` or `12345-6789`; elsewhere optional, up to 20 |
| `country` | ISO 3166 alpha-2, like `CA`, `US` or `FR`; default `CA` |

A string is still accepted, as before: it is read into the fields. One that doesn't read cleanly
(say, a company name on its own line, or no postal code) is kept as typed and printed as typed; it
is returned as `{ ...the fields found, "legacy": "<as typed>" }`, and sent back like that it stays
as it is. Send the fields without `legacy` to replace it. A value that isn't valid is refused with
`400` and why.

## Clients

### GET /v1/clients

```json
{ "clients": [ { "name": "Northwind", "rate": 110, "currency": "CAD", "email": "billing@northwind.test" } ] }
```

### GET /v1/clients/&lt;name&gt;

One client, or `404`.

### PUT /v1/clients/&lt;name&gt;

Creates the client or sets the fields given; `null` clears one. The name is 1 to 80 characters,
without `/` or `\`. Returns the client.

| Field | Type | Rules |
|---|---|---|
| `email` | string | an email address, up to 200; printed on the invoice under "Billed to" (Workstub never emails clients) |
| `legalName` | string | up to 200: printed as the invoice's "Bill to" name; default: the client's name, which stays its key everywhere else |
| `contact` | string | up to 120 ("Attn") |
| `rate` | number | 0 to 1,000,000 per hour; without one, amounts are `null` |
| `currency` | string | 3 capital letters; default: your settings' |
| `address` | object or string | a postal address; see [Addresses](#addresses) |
| `taxId` | string | up to 60 |
| `taxes` | `{name, rate, number?}[]` | up to 5; replaces your default taxes for this client |
| `cycle` | string | `week`, `2weeks`, `month` (default) or `off`: the billing cycle; at its end the three documents are emailed to you (Professional) |
| `sendDaysBefore` | integer | 0 (default) to 14: email them that many days before the cycle ends |
| `paymentTermsDays` | number | 0 to 365; overrides your settings' |
| `notes` | string | up to 1000; on this client's invoices instead of yours |
| `locale` | string | like `fr-CA`: the documents' language (en, fr, es) and formatting |
| `feePerYear` | number | 0 to 1,000,000,000: bill this fixed fee a year instead of hours (the rate is then unused) |
| `feeFrom` | string | `YYYY-MM-DD`: the fee's first day (optional) |
| `feeUntil` | string | `YYYY-MM-DD`: the fee's last day (optional) |
| `invoiceDescription` | string | up to 400: the invoice line's words, per hour or fixed fee; default "Professional services", in the client's language. `feeDescription`, its old name, is accepted |
| `hoursPerWeek` | number | 1 to 80 (default 40): a fixed fee's hours a week, which set what an [unpaid hour](#unpaid-time) takes off it |
| `unpaid` | `{date, hours, note?}[]` | a fixed fee's [unpaid time](#unpaid-time), the whole list: one per date, hours more than 0 to 24, a note up to 200; `null` or `[]`: none |
| `paymentMethods` | string[] | the [payment methods](#payment-methods) (their ids) printed on this client's invoice, in this order; `[]` or `null`: none (the default). Read back with the client |

**Fixed fee.** A client with `feePerYear` is billed a twelfth of it per calendar month, whatever
the month's length. An invoice has one fee line per month its dates touch: the month's fee × the
days covered ÷ the days in that month (November 16 to 30: 15/30), the days covered being the
invoice's within `feeFrom` and `feeUntil`. Each line is rounded once to the cent; the subtotal is
their sum, and taxes apply to it as usual (400,000 a year, November 16 to 30: 16,666.67, HST 13 %
2,166.67, total 18,833.34). The invoice has only the fee's lines; the work is on the timesheet,
with the fee under its total. The fee is owed with or without work (with none, there is no
timesheet to make). A day already on
another invoice of the client is never billed again (made again, an invoice keeps its own days).
Scheduled delivery does the same. The timesheet has no rate or amount column and shows the fee
under its total.

```json
{
  "name": "Boreal",
  "rate": 100,
  "currency": "CAD",
  "email": "factures@boreal.test",
  "contact": "Élise Tremblay",
  "paymentTermsDays": 45,
  "notes": "Bon de commande 4471",
  "locale": "fr-CA",
  "cycle": "month",
  "sendDaysBefore": 2
}
```

### DELETE /v1/clients/&lt;name&gt;

Returns `{ "deleted": "<name>" }`, or `404`. Its entries stay in the record.

### Unpaid time

A fixed-fee client's hours off: a date and its hours (8 a full day, 4 a half day), with an
optional note for you (never printed). Kept on the client (`unpaid`), never work: no entry, no
hours. Each unpaid hour comes off the fee at `feePerYear / (52 × hoursPerWeek)`, the same in every
month: 400,000 a year at 40 h a week is 192.3077 an hour, so 4 h is 769.23 and 8 h is 1,538.46.
The invoice has one line per date under its month's fee line ("Unpaid time · Dec 12 · 4.00 h",
−$769.23), each rounded to the cent; a month's lines never take off more than its fee line. Taxes
apply to the subtotal after them (December 2026, 4 h and 8 h off: 33,333.33 − 769.23 − 1,538.46 =
31,025.64, HST 13 % 4,033.33). Only dates inside the invoice's fee lines are deducted; unpaid time
outside `feeFrom` to `feeUntil`, or for a client billed per hour, is refused (`400`). Unbilled and
today's amount ([earnings](#get-v1earnings)) count the unpaid time up to today; the cycle's
projection ([analytics](#get-v1analytics)) all of it.

An invoice keeps what it deducted (`unpaid`: `{ "<date>": hours }`). Unpaid time added, changed or
removed later for a date on it doesn't change it: the invoice is `pending` (in
[GET /v1/documents](#get-v1documents) and on the day) until it is [reissued](#post-v1documentsidreissue).

#### GET /v1/clients/&lt;name&gt;/unpaid

`{ "client", "hoursPerWeek", "rate" (an unpaid hour, to the cent), "unpaid": [{ "date", "hours",
"note"?, "amount", "invoice": { "id", "number" } | null, "pending" }] }`, in date order.

#### POST /v1/clients/&lt;name&gt;/unpaid

`{ "date": "2026-12-11", "hours": 4, "note": "Friday afternoon" }`: sets that date's unpaid time,
replacing what the date had. Returns the day as listed.

#### DELETE /v1/clients/&lt;name&gt;/unpaid/&lt;date&gt;

`{ "deleted": "<date>", "invoice", "pending" }`; `404` when the date has none.

## Payment methods

How your invoices say to pay you. You can have up to 10; each client chooses which print on its
invoice (`paymentMethods` on the client). The invoice prints them under the totals, under
PAYMENT, in its language, with every value in full: the PDF is the only place a value appears.

Sensitive values (account numbers, transit, institution, routing, IBAN, sort code, the email or
phone of an e-Transfer or Zelle, the account holder, an "other" method's text) are kept
encrypted, and the API only ever returns them masked: `•••053` (the last 3 characters of a value
of 7 or more), `•••` for a shorter one. Type, label, country, bank name and address, BIC, account
type and a link's URL are returned as they are. Payment details are never synced to your
computers, never in logs, and never in an email's text; they are deleted with your account.

Every change (added, changed, removed) is emailed to you: what changed, by kind and masked value,
and when.

**Who may change them.** Over HTTP, adding, changing or removing a method needs the site's
session (signed in on workstub.dev) **signed in within the last 5 minutes**; otherwise the
answer is `401` with `{ "error", "reauth": true }`: sign in again (the app runs Google's sign-in
again and retries). API keys, plan tokens and a computer's session can read them (masked) but
not change them (`403`). The MCP server's tools (`add_payment_method` and the others) change them
with the agent's own sign-in (its OAuth token), without the 5 minutes; the email is sent all the
same.

| Type | Bank's country | Fields |
|---|---|---|
| `etransfer` | CA | Interac e-Transfer: `email` or `phone` |
| `eft` | CA | direct deposit: `institution` (3 digits), `transit` (5), `account` (7 to 12), `holder` |
| `ach` | US | `routing` (9 digits, ABA check digit), `account` (4 to 17), `accountType` (`checking` or `savings`), `holder` |
| `wire` | US | `routing`, `account`, `bankName` |
| `zelle` | US | `email` or `phone` |
| `uk` | GB | `sortCode` (6 digits, written 12-34-56), `account` (8 digits), `holder` |
| `iban` | an IBAN country | `iban` (its country's length, check digits), `bic` (8 or 11), `holder` |
| `intlwire` | any | `bic`, `account` (an account number or an IBAN), `bankName`, `bankAddress` (optional) |
| `link` | any | `url`: an https link (a Stripe Payment Link or another), printed "Pay online: <url>" |
| `other` | any | `text`: up to 300 characters, 6 lines |

Every method also has `country` (the bank's, ISO 3166 alpha-2; default: your address's) and an
optional `label` (up to 60, yours: shown in the app, not printed).

### GET /v1/payment

`{ "methods": [ { "id", "type", "country", "label"?, ...fields, "added", "changed" } ], "country" }`:
`country` is the default bank country.

### POST /v1/payment

Adds one: `{ "type", "country"?, "label"?, ...its fields }`. Returns it, masked.

```json
{ "type": "eft", "institution": "999", "transit": "12345", "account": "1234567053", "holder": "Sample Consulting Inc." }
```

### PATCH /v1/payment/&lt;id&gt;

Changes the fields given. A field left out, or sent back masked exactly as it was returned, keeps
its stored value; a masked value that isn't the one shown is refused. `type` and `country` can't
change (remove the method and add another). Returns it, masked; `404` for an unknown id.

### DELETE /v1/payment/&lt;id&gt;

Removes it, and from every client's `paymentMethods`. Returns `{ "deleted": "<id>" }`.

On this computer's API (the CLI's local book) these answer `404`: payment details are kept only
on the account.

## Entries

An entry is one piece of work on one day.

| Kind | Key | Source |
|---|---|---|
| `recorded` | `<session>\|<date>`, like `claude-code-abc-123\|2026-12-08` | the plugin's recorder, synced |
| `manual` | `m_<12 hex>` | added by hand through the API, MCP or app |

Recorded entries can't be created through the API, and are never deleted. Your edits sit beside
what was recorded.

### GET /v1/entries

| Query | Required | |
|---|---|---|
| `from` | yes | `YYYY-MM-DD` |
| `to` | yes | `YYYY-MM-DD` |
| `client` | no | a client's name, or `none` for unassigned work |
| `status` | no | `billable` (billable, more than 0 h, on no invoice yet), `invoiced` (on an invoice) or `not-billable` (not billable, or 0 h); anything else answers `400` |

Returns `{ "entries": [...] }`, sorted by date and start. All entries in the range are returned;
there is no paging. A range (here and for documents) is at most 400 days, between 2000 and 2100;
a longer one answers `400`.

```json
{
  "entries": [
    {
      "key": "claude-code-abc-123|2026-12-08",
      "kind": "recorded",
      "client": "Northwind",
      "clientHow": "you",
      "place": "9f2c4e1a7b3d5c80",
      "date": "2026-12-08",
      "start": "2026-12-08T15:00:00.000Z",
      "end": "2026-12-08T17:02:10.000Z",
      "session": "claude-code-abc-123",
      "short": "s_4be1c2",
      "agent": "claude-code",
      "recorded": 1.92,
      "hours": 2,
      "description": "Fixed duplicate charges on retry",
      "billable": true,
      "edited": [],
      "files": 4,
      "head": "5d1e…c07a",
      "device": "6f1c2b9e-0d4a-4c1e-9b7a-2f5d8e3a1c44",
      "receipt": "eyJ…",
      "overlaps": []
    },
    {
      "key": "m_3f9a2c1b7d4e",
      "kind": "manual",
      "client": "Northwind",
      "clientHow": "you",
      "date": "2026-12-08",
      "start": "2026-12-08T00:00:00",
      "recorded": null,
      "hours": 0.5,
      "description": "Call with Northwind",
      "billable": true,
      "edited": [],
      "overlaps": [],
      "invoice": null
    }
  ]
}
```

| Field | Meaning |
|---|---|
| `client` | a name, `false` (not client work) or `null` (unassigned) |
| `clientHow` | `"you"` (chosen for the session), `"auto"` (its folder's rule), `"computer"` (the answer of the computer that recorded it) or `null` |
| `device` | the computer that recorded it |
| `place` | a hash of the folder it ran in, never the folder |
| `recorded` | hours recorded (active time); `null` for manual entries |
| `hours` | hours billed: your edit, else `recorded`, with the client's day rounded to the quarter hour on its largest entry (invoiced work: as invoiced) |
| `edited` | which fields you changed |
| `overlaps` | short ids of other recorded sessions that ran at the same time that day |
| `imported` | `true` when rebuilt from an agent's transcript by `import` |
| `invoice` | the invoice it is on, `{ "id", "number" }` (`id`: its document in `GET /v1/documents`), or `null` |

### Invoiced work

An entry is on an invoice when the invoice's document lists its key in `entries`; for invoices
made before documents listed entries, when its date is in the invoice's `from`–`to` for that
client. Only billable work of more than 0 h is ever on one. An invoice made again keeps its
number, and the latest one counts.

Invoiced work can't change: `PATCH` of its `hours`, `description`, `billable` or `client` (or the
`client` of a session with any day on an invoice), and `DELETE` of an invoiced manual entry,
answer `409` "This work is on invoice 2026-0004."

### POST /v1/entries

Adds work by hand.

| Field | Type | Required | Rules |
|---|---|---|---|
| `client` | string | yes | an existing client (`404` otherwise) |
| `date` | string | yes | `YYYY-MM-DD` |
| `hours` | number | yes | 0 to 24 |
| `description` | string | no | up to 2000 |
| `billable` | boolean | no | default `true` |

Returns the new entry. Each call adds a new entry: there is no idempotency key.

### PATCH /v1/entries/&lt;key&gt;

Recorded entries:

| Field | Type | |
|---|---|---|
| `hours` | number or `null` | 0 to 24; `null` goes back to the recorded hours |
| `description` | string or `null` | up to 2000; `null` goes back to the recorded summary |
| `billable` | boolean or `null` | `false` keeps it off invoices |
| `client` | string, `false` or `null` | for the whole session, every day of it; `null` forgets your choice |
| `folder` | `true` | with `client`: also the rule for every session in its folder |

Manual entries: any of `client`, `date`, `hours`, `description`, `billable`.

Returns the entry. `404` if the entry or client doesn't exist; `409` if it is
[invoiced](#invoiced-work).

### Who an entry is for

A session on an invoice is its invoice's client. Otherwise, the first that has an answer: the
session's own choice, its folder's rule (only rules you made), the answer of the computer that
recorded it, else unassigned.

### GET /v1/computers

`{ "computers": [{ "id": "6f1c…", "client": "Northwind" }] }`. `client`: a name, `false` (not
client work), `"several"` (each session is asked) or `null`.

### PUT /v1/computers/&lt;id&gt;

`{ "client": "Northwind" | false | "several" | null }`. The computer's sessions without a choice of
their own, or a folder rule, follow it. `404` if the client doesn't exist.

### DELETE /v1/entries/&lt;key&gt;

Manual entries only. Returns `{ "deleted": "<key>" }`. A recorded entry answers `409` "recorded
work can't be deleted; set billable: false to keep it off invoices".

## Earnings

### GET /v1/earnings

| Query | |
|---|---|
| `client` | only this client (`404` if unknown) |
| `period` | `current` (default) or `previous`: each client's whole cycle before the current one |
| `hide` | `1`: amounts are `null` |

Today's and this (or the previous) billing cycle's work per client and currency. The cycle is the client's `cycle`
(`week`, `2weeks` or `month`; the calendar month when it is `off`). `billing`: `hour` or
`fixed`. A fixed-fee client earns its fee by the day: today's `amount` is one day's fee, and
`unbilled.amount` is the fee for the cycle's days up to today that no invoice of the client's
covers (its dates), both less the [unpaid time](#unpaid-time) on those days (today's never below
0); its hours are counted as anyone's. Amounts are `null`
for clients without a rate or fee, and for all when `hideAmounts` is on. Amounts are never added across
currencies. `billable` counts work added by hand; `manual` is that part of it, which has no
recorded time behind it. `status`: `ready` (billable work on no invoice yet), `invoiced` (all of
it is on invoices) or `none`. `days`: every day the cycles cover up to today, with billable hours
from recorded work and added by hand.

```json
{
  "today": "2026-12-15",
  "period": "current",
  "hidden": false,
  "clients": [
    {
      "client": "Northwind",
      "currency": "CAD",
      "rate": 100,
      "status": "ready",
      "today": { "recorded": 2.37, "billable": 2.5, "amount": 250 },
      "cycle": {
        "kind": "month", "from": "2026-12-01", "to": "2026-12-31",
        "recorded": 30.12, "billable": 31.5, "manual": 1,
        "unbilled": { "hours": 31.5, "amount": 3150 },
        "invoiced": { "count": 0, "amount": 0 }
      }
    }
  ],
  "totals": [
    {
      "currency": "CAD",
      "today": { "recorded": 2.37, "billable": 2.5, "amount": 250 },
      "cycle": { "recorded": 30.12, "billable": 31.5, "manual": 1, "unbilled": 3150, "invoiced": 0 }
    }
  ],
  "days": [{ "date": "2026-12-01", "recorded": 4, "manual": 0 }],
  "unassigned": { "today": 0.75 }
}
```

### GET /v1/analytics

| Query | |
|---|---|
| `from`, `to` | `YYYY-MM-DD`, at most 400 days apart |
| `client` | only this client (`404` if unknown) |
| `hide` | `1`: amounts are `null` |

The numbers behind the app's Analytics and the delivery email
(all from `lib/stats.mjs`). Hours are billable hours; `manual` is the part of them added by hand
(no recorded time behind it); `recorded` is recorded time. No ratio between them is given. Amounts are
before taxes, per currency, never added across currencies.

```json
{
  "from": "2026-01-01", "to": "2026-12-31", "today": "2026-12-15", "hidden": false,
  "cycle": [
    { "client": "Northwind", "currency": "CAD", "kind": "month", "from": "2026-12-01", "to": "2026-12-31",
      "hours": 31.5, "manual": 1, "recorded": 30.12, "amount": 3150, "projected": 6510, "projectedHours": 65.1,
      "avgPerDay": 3.5, "daysWorked": 9, "byDay": [{ "date": "2026-12-01", "hours": 4 }] }
  ],
  "currencies": [{ "currency": "CAD", "hours": 410.25, "manual": 12, "recorded": 402.8, "amount": 41025 }],
  "months": [{ "month": "2026-12", "hours": 31.5, "manual": 1, "recorded": 30.12, "amounts": { "CAD": 3150 } }],
  "clients": [{ "client": "Northwind", "currency": "CAD", "hours": 410.25, "manual": 12, "recorded": 402.8, "amount": 41025 }],
  "hours": 410.25, "manual": 12, "recorded": 402.8, "daysWorked": 118, "avgPerDay": 3.48,
  "byWeekday": [80, 92.5, 88, 75.25, 60, 10.5, 4]
}
```

`cycle`: each client's current cycle so far, with `projected` and `projectedHours` (the amount and
hours at this pace by the cycle's end), `null` until 5 days are worked in the cycle.
`byWeekday`: Monday first.

## Documents

### POST /v1/documents

Makes or previews a timesheet (.xlsx) and invoice (PDF) for a client and range.

| Field | Type | Required | Rules |
|---|---|---|---|
| `client` | string | yes | an existing client |
| `from` | string | yes | `YYYY-MM-DD` |
| `to` | string | yes | `YYYY-MM-DD`, not before `from` |
| `make` | string[] | no | any of `timesheet`, `invoice`; default both. `report` is refused (400): there is no work report |
| `exclude` | string[] | no | entry keys to leave out |
| `preview` | `true` or `"files"` | no | see below; free on every account |
| `send` | `"me"` | no | also email them to you; not with `preview` |

Only entries with `billable: true` and hours above 0 go into the documents. The timesheet has a
line per entry; the invoice sums them, as invoices do: per hour, one line for the period
(`invoiceDescription`, the service period under it, the hours, rate and amount; one per rate),
then Hours, Subtotal, taxes and the total due; a fixed fee, its fee lines only. The timesheet's
total is the invoice's subtotal, and the invoice still records every entry it bills. Entries already on a different [invoice](#invoiced-work) are left out of all three
(and the preview); making the same invoice again (same client and range, so the same number) keeps
its own. `alreadyInvoiced` in the answer says how many entries were left out.

A range may end after today: it isn't refused, and the preview's and Make's answers carry
`"endsAfterToday": true` (not kept with the record), so the period can be said not to be over yet.

#### Preview

`preview: true` returns the lines and totals. Nothing is saved or numbered.

```json
{
  "preview": true,
  "client": "Northwind",
  "from": "2026-12-01",
  "to": "2026-12-31",
  "currency": "CAD",
  "entries": ["claude-code-abc-123|2026-12-08", "m_3f9a2c1b7d4e"],
  "excluded": [],
  "hours": 2.5,
  "subtotal": 250,
  "taxes": [{ "name": "HST", "rate": 13, "amount": 32.5 }],
  "total": 282.5,
  "alreadyInvoiced": 0,
  "lines": [ { "key": "claude-code-abc-123|2026-12-08", "...": "entry fields" } ]
}
```

`entries` lists the work that goes into the documents. `preview: "files"` returns the same
summary without `lines`, plus `files`, each document's file (`name`, `type`, `data` in base64):

- With Workstub Professional, exactly the file Make produces: the invoice's number (its own when
  it was made before, else the next one), dates, wording and footer. Only the proof is missing; it
  is added when the document is made. Names end in `-preview`.
- Without it, each document as a PDF marked PREVIEW on every page (the timesheet too), with the
  invoice number it would get and no proof. Not valid as an invoice.

The number is read, never given: previewing doesn't advance the counter. Nothing is kept.

`subtotal`, `taxes` amounts and `total` are `null` / empty when the client has no rate. For a
fixed-fee client, `subtotal` is the fee for the dates.

#### Make (Professional)

Returns the document record, `alreadyInvoiced` (not kept with the record) and the files,
base64-encoded:

```json
{
  "document": {
    "id": "a1b2c3d4e5f6",
    "made": "2026-12-31T22:04:11.512Z",
    "client": "Northwind",
    "from": "2026-12-01",
    "to": "2026-12-31",
    "currency": "CAD",
    "entries": ["claude-code-abc-123|2026-12-08", "m_3f9a2c1b7d4e"],
    "excluded": [],
    "hours": 2.5,
    "subtotal": 250,
    "taxes": [{ "name": "HST", "rate": 13, "amount": 32.5 }],
    "total": 282.5,
    "number": "2026-0004",
    "files": [
      "timesheet-Northwind-2026-12-01.xlsx",
      "invoice-2026-0004.pdf",
      "invoice-2026-0004.json"
    ],
    "sent": { "to": "lena@example.com", "at": "2026-12-31T22:04:11.512Z" }
  },
  "alreadyInvoiced": 0,
  "files": [
    { "name": "timesheet-Northwind-2026-12-01.xlsx", "type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "data": "UEsDBBQ…" },
    { "name": "invoice-2026-0004.pdf", "type": "application/pdf", "data": "JVBERi0…" },
    { "name": "invoice-2026-0004.json", "type": "application/json", "data": "ewogICJ…" }
  ]
}
```

- `number` is the invoice number (`<year>-<sequence>`), or `null` without an invoice. Making the
  same client and range again reuses its number.
- The `.xlsx` and PDFs carry Workstub's proof: a signature and an RFC 3161 timestamp, checked at
  workstub.dev/verify. It shows the file is unchanged since then. It does not show the work was
  correct, the hours were justified, or that all work was recorded.
- The invoice `.json` is for `workstub verify`. It isn't emailed.
- `send: "me"` emails the three documents to the account's address in one short email (the total,
  a few numbers about the work, and a link to resend them from the app); `sent` is `{ "to", "at" }`.
  Workstub emails documents only to you: forward them to your client.

#### Errors

| Status | Message (start) |
|---|---|
| `400` | "from and to must be dates like 2026-12-01, from first"; "make must list any of …"; `send must be "me"`; "a preview isn't sent" |
| `402` | the upgrade message (below) |
| `404` | "no such client" |
| `409` | "no work in this range for this client" |
| `409` | "no billable work in this range for an invoice" (also when all of it is on another invoice) |
| `409` | "add your business name first …" (invoice without `name` in settings) |
| `429` | more than 50 sends today |

The `402` body says what the work comes to and links to checkout:

```json
{ "error": "Northwind · December 2026 — 2.5 billable hours · $250.00 ready to invoice. Your paperwork is ready: upgrade to Professional (US$19/month, cancel anytime) to make the invoice and timesheet from 1 recorded session. Your records stay yours. → https://checkout.stripe.com/…" }
```

### POST /v1/documents/<id>/reissue

Reissues an invoice (Professional), when some of its information was wrong: makes it again with
today's settings and client details (a fixed fee's current unpaid time too), the same number and
the same entries (those of its latest issue; work added to its dates since is left for the next
invoice), with Workstub's proof. No body.
It is never emailed.

Returns what [Make](#make-professional) returns, for the invoice only (`invoice-<number>.pdf` and
`.json`): a new document record with `reissues`, the id of the document it remakes. `404` for an
unknown id; `409` "Only an invoice can be reissued." for a document without an invoice.

### GET /v1/documents

What was made, newest first (the newest 500): `{ "documents": [ <document>, … ] }`. Each is the
`document` record above, without the files. Documents emailed by the billing cycle have
`"scheduled": true`. A fixed-fee invoice whose [unpaid time](#unpaid-time) changed since it was
made has `"pending": true` until it is reissued.

Files are not kept and can't be downloaded again from this endpoint.

## Chat backups

Kept only with `keepChats` on (Professional). Listing and deleting work on every account, with or
without a plan.

| Method and path | Response |
|---|---|
| `GET /v1/chats` | `{ "chats": [ { "session", "client", "date", "last", "bytes" } ] }`, newest first; `client` is a name or `null`, `date` the session's first day with work (`null` for a session of no time recorded), `last` its last event's time (ISO) |
| `DELETE /v1/chats/<session>` | `{ "deleted": "<session>" }`, or `404` "No such chat." |
| `DELETE /v1/chats` | `{ "deleted": <count> }` |

Deleting is immediate and can't be undone. A deleted chat is never kept again.

## Report a problem

### POST /v1/problems

Sends a problem report to Workstub's team, who reply to the account's email. Every account; at
most 5 an hour (`429` after).

| Field | Type | Required | Constraints |
|---|---|---|---|
| `what` | string | yes | what happened, 1 to 5000 characters |
| `details` | object | no | any of `appVersion`, `page`, `browser`, `lastError`, `pluginVersion`, `os`, `lastSyncError` (strings, one line each, up to 1000 characters) |

Returns `{ "sent": true }`. When it can't be sent, `502`: try again in a few minutes.

## Examples

Add a client and two hours of work, then preview the month:

```sh
KEY=wsk_…   # from workstub.dev/account
API=https://workstub.dev/v1

curl -s -X PUT "$API/clients/Northwind" \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"rate": 110, "currency": "CAD", "email": "billing@northwind.test"}'

curl -s -X POST "$API/entries" \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"client": "Northwind", "date": "2026-12-08", "hours": 2, "description": "Planning call"}'

curl -s -X POST "$API/documents" \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"client": "Northwind", "from": "2026-12-01", "to": "2026-12-31", "preview": true}'
```

Mark a recorded entry not billable (note the encoded `|`):

```sh
curl -s -X PATCH "$API/entries/claude-code-abc-123%7C2026-12-08" \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"billable": false}'
```
