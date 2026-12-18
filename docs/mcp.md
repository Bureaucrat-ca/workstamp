# MCP server

The hosted MCP server at `https://workstub.dev/mcp` gives an agent the account's clients, entries,
earnings, settings, chat backups and documents. It works on every account, free or
Professional. Each tool calls the [/v1 API](api.md) on the signed-in account and returns its body.

## Connect

The Claude Code and Codex plugins already include it: nothing to add. In Claude Code the plugin
signs it in with the computer's own sign-in (the setup skill's `login`); until then, or if that
doesn't work, `/mcp` → `workstub` signs in directly. Codex signs in with its own OAuth.

Clients without the plugin need remote MCP (Streamable HTTP) with OAuth. For example:

```sh
claude mcp add --transport http workstub https://workstub.dev/mcp
```

The client opens a browser page. Sign in with Google or a 6-digit code sent by email. There is no
key to copy.

## Transport

| | |
|---|---|
| URL | `https://workstub.dev/mcp` |
| Transport | Streamable HTTP, stateless: no session id, nothing kept between requests |
| Methods | `POST` only. `GET` answers `405` with a JSON-RPC error. |
| Responses | JSON (`application/json`), not SSE |
| Server name | `workstub`, version `1.0.0` |
| Server instructions | "Dates are YYYY-MM-DD in the account's time zone." |

## Authentication

OAuth 2.1 with dynamic client registration (RFC 7591) and PKCE (S256 only). Only access tokens
issued by `/oauth/token` work on `/mcp`. API keys (`wsk_…`) and site sessions don't.

A request without a valid token gets `401` and:

```
WWW-Authenticate: Bearer resource_metadata="https://workstub.dev/.well-known/oauth-protected-resource"
```

An expired or unknown token adds `error="invalid_token"`.

### Endpoints

| Endpoint | Purpose |
|---|---|
| `GET /.well-known/oauth-protected-resource` (also `/mcp` suffix) | Resource metadata: `resource` is `https://workstub.dev/mcp`, `authorization_servers` is `["https://workstub.dev"]` |
| `GET /.well-known/oauth-authorization-server` (also `/mcp` suffix) | Authorization server metadata |
| `POST /oauth/register` | Dynamic client registration |
| `GET /oauth/authorize` | Sign-in page |
| `POST /oauth/token` | `authorization_code` and `refresh_token` grants |

### Authorization server metadata

| Field | Value |
|---|---|
| `issuer` | `https://workstub.dev` |
| `response_types_supported` | `["code"]` |
| `response_modes_supported` | `["query"]` |
| `grant_types_supported` | `["authorization_code", "refresh_token"]` |
| `code_challenge_methods_supported` | `["S256"]` |
| `token_endpoint_auth_methods_supported` | `["none", "client_secret_post", "client_secret_basic"]` |
| `authorization_response_iss_parameter_supported` | `true` |

No scopes are defined.

### Registration

- `redirect_uris`: 1 to 10. Each must be `https`, or `http` on `localhost`, `127.0.0.1` or `[::1]`,
  with no fragment or credentials.
- `grant_types` must include `authorization_code`. `response_types` must include `code`.
- `token_endpoint_auth_method`: `none` (default), `client_secret_post` or `client_secret_basic`. A
  `client_secret` is returned for the last two.
- `client_name` (optional, up to 100 characters) is shown on the sign-in page.
- Answers `201`. A registration lasts 365 days and is extended each time the client uses the token
  endpoint.
- Limited to 200 registrations a day per IP address.

### Authorization

- `response_type=code`, `code_challenge`, `code_challenge_method=S256` are required. `state` is
  returned.
- `redirect_uri` is required when the client registered more than one.
- `resource`, if sent, must be `https://workstub.dev/mcp`.
- The redirect carries `code`, `state` and `iss`.

### Lifetimes

| Item | Lifetime |
|---|---|
| Sign-in page | 15 minutes |
| Emailed code | 15 minutes, 5 tries |
| Authorization code | 5 minutes, single use |
| Access token | 1 hour (`expires_in: 3600`) |
| Refresh token | 90 days, single use, rotated on each refresh |

Deleting the account stops its access tokens at once. Refresh tokens issued before the deletion
are refused (`invalid_grant`).

## Limits

- 2000 requests a day per account, shared with the /v1 API (sync counts apart). The day starts at 00:00 UTC.
  Each tool call counts once per /v1 call it makes. `initialize` and `tools/list` don't count.
- Over the limit, the tool call returns an error: "Too many attempts. Try again later."
- `make_documents` with `send`: at most 50 emails a day per account.

## Results and errors

- A result's first content item is `text`: the /v1 response body as JSON.
- `preview_documents` with `files` and `make_documents` add one `resource` item per file:
  `mimeType` and `blob` (base64).
- A failed call returns `isError: true` with the /v1 error message as its text.
- Dates are `YYYY-MM-DD` in the account's time zone (see [api.md](api.md#dates-and-times)).

## Tools

Annotations:

| Label | Annotations |
|---|---|
| read | `readOnlyHint: true`, `openWorldHint: false` |
| write | `readOnlyHint: false`, `destructiveHint: false`, `openWorldHint: false` |
| destructive | write with `destructiveHint: true` |

| Tool | Annotations | Plan | Calls |
|---|---|---|---|
| `list_clients` | read | any | `GET /v1/clients` |
| `update_client` | write | any | `PUT /v1/clients/<name>` |
| `delete_client` | destructive | any | `DELETE /v1/clients/<name>` |
| `list_unpaid_time` | read | any | `GET /v1/clients/<name>/unpaid` |
| `add_unpaid_time` | write | any | `POST /v1/clients/<name>/unpaid` |
| `remove_unpaid_time` | destructive, `idempotentHint: true` | any | `DELETE /v1/clients/<name>/unpaid/<date>` |
| `get_settings` | read | any | `GET /v1/settings` |
| `list_payment_methods` | read | any | `GET /v1/payment` |
| `add_payment_method` | write | any | `POST /v1/payment` |
| `update_payment_method` | write | any | `PATCH /v1/payment/<id>` |
| `remove_payment_method` | destructive, `idempotentHint: true` | any | `DELETE /v1/payment/<id>` |
| `update_settings` | write | any | `PATCH /v1/settings` |
| `list_entries` | read | any | `GET /v1/entries` |
| `update_entry` | write | any | `PATCH /v1/entries/<key>` |
| `add_entry` | write | any | `POST /v1/entries` |
| `delete_entry` | destructive | any | `DELETE /v1/entries/<key>` |
| `earnings` | read | any | `GET /v1/earnings` |
| `analytics` | read | any | `GET /v1/analytics` |
| `list_chats` | read | any | `GET /v1/chats` |
| `delete_chat` | destructive, `idempotentHint: true` | any | `DELETE /v1/chats/<session>` |
| `delete_all_chats` | destructive, `idempotentHint: true` | any | `DELETE /v1/chats` |
| `preview_documents` | read | any | `POST /v1/documents` with `preview` |
| `make_documents` | write, `openWorldHint: true` | Professional | `POST /v1/documents` |
| `reissue_invoice` | write | Professional | `POST /v1/documents/<id>/reissue` |
| `mark_billed` | write | any | `POST /v1/documents/billed` |
| `unmark_billed` | destructive, `idempotentHint: true` | any | `DELETE /v1/documents/<id>` |
| `list_documents` | read | any | `GET /v1/documents` |
| `report_problem` | write, `openWorldHint: true` | any | `POST /v1/problems` |

Inputs marked "nullable" accept `null` to clear the field. Optional inputs left out are not changed.
The /v1 API checks every value again; see [api.md](api.md) for its rules.

### list_clients

Your clients. No inputs.

Returns `{ "clients": [ { "name", ...fields } ] }`.

### update_client

Adds a client or changes the fields given.

| Input | Type | Required | Constraints |
|---|---|---|---|
| `name` | string | yes | 1 to 80 characters, no `/` or `\` |
| `email` | string | no, nullable | email address, up to 200; printed on the invoice (Workstub never emails clients) |
| `legalName` | string | no, nullable | up to 200: the invoice's "Bill to" name; default: the client's name |
| `contact` | string | no, nullable | up to 120 ("Attn") |
| `address` | object or string | no, nullable | `{street, unit?, city, region?, postal?, country?}`; or text, read into the fields; see Addresses in docs/api.md |
| `taxId` | string | no, nullable | up to 60 |
| `notes` | string | no, nullable | up to 1000; replaces your settings' notes on this client's invoices |
| `rate` | number | no, nullable | 0 or more (API: at most 1,000,000) |
| `currency` | string | no, nullable | 3 capital letters, like `CAD` |
| `paymentTermsDays` | integer | no, nullable | 0 to 365 |
| `locale` | string | no, nullable | like `fr-CA`, `es-MX`, `en-US`; documents in en, fr or es |
| `taxes` | `{name, rate, number?}[]` | no, nullable | up to 5; `rate` in percent |
| `cycle` | string | no | `week`, `2weeks`, `month` or `off`: the billing cycle; at its end the documents are emailed to the user (Professional) |
| `sendDaysBefore` | integer | no | 0 to 14: email them that many days before the cycle ends |
| `feePerYear` | number | no, nullable | 0 or more: bill a fixed fee a year instead of hours (null: per hour) |
| `feeFrom` | string | no, nullable | `YYYY-MM-DD`: the fee's first day |
| `feeUntil` | string | no, nullable | `YYYY-MM-DD`: the fee's last day |
| `invoiceDescription` | string | no, nullable | up to 400: the invoice line's words, per hour or fixed fee; default "Professional services", in the client's language (`feeDescription`, its old name, is accepted) |
| `hoursPerWeek` | number | no, nullable | 1 to 80 (default 40): a fixed fee's hours a week; an unpaid hour comes off at `feePerYear / (52 × hoursPerWeek)` |
| `unpaid` | `{date, hours, note?}[]` | no, nullable | a fixed fee's unpaid time, the whole list (one per date); to add or remove one day, `add_unpaid_time` and `remove_unpaid_time` |
| `paymentMethods` | string[] | no, nullable | the payment methods (ids from `list_payment_methods`) printed on this client's invoice, in this order; `[]` or `null`: none |

Returns the client: `{ "name", ...fields }`. A fixed fee is billed a twelfth per month, prorated
by the days an invoice covers, one line per month; see `PUT /v1/clients` in docs/api.md.

### delete_client

Deletes a client. Its work stays in the record.

| Input | Type | Required |
|---|---|---|
| `name` | string | yes |

Returns `{ "deleted": "<name>" }`. An unknown client fails with "no such client".

### list_unpaid_time

A fixed-fee client's unpaid time (hours off, deducted from its fee; never work).

| Input | Type | Required |
|---|---|---|
| `client` | string | yes |

Returns `{ "client", "hoursPerWeek", "rate", "unpaid": [ { "date", "hours", "note"?, "amount",
"invoice": { "id", "number" } | null, "pending" } ] }`. `pending: true`: the date is on an invoice
made before this unpaid time; it stays as made until `reissue_invoice`.

### add_unpaid_time

Sets a fixed-fee client's unpaid time on a date ("I took Friday afternoon off unpaid": that
Friday, 4 h). A date already there gets these hours.

| Input | Type | Required | Constraints |
|---|---|---|---|
| `client` | string | yes | a fixed-fee client |
| `date` | string | yes | `YYYY-MM-DD`, inside the fee's dates |
| `hours` | number | yes | more than 0, at most 24 (8 a full day, 4 a half day) |
| `note` | string | no | up to 200; never printed |

Returns the day as `list_unpaid_time` lists it. See Unpaid time in docs/api.md.

### remove_unpaid_time

| Input | Type | Required |
|---|---|---|
| `client` | string | yes |
| `date` | string | yes |

Returns `{ "deleted": "<date>", "invoice", "pending" }`; `pending: true` when an invoice already
made deducted it.

### get_settings

Your business details. No inputs. Returns the settings object (see `GET /v1/settings`).

### Payment methods

How the user's invoices say to pay them (see "Payment methods" in [api.md](api.md): the kinds by
the bank's country and their fields). Sensitive values are only ever returned masked (`•••053`);
the full values are printed on invoices only. Every change emails the user what changed.

Over the MCP server, the agent's sign-in (its OAuth token) is enough to change them; the web's
rule (signed in within the last 5 minutes) applies to the site's session only. The email is sent
for changes made here too, saying they came through the agent.

- `list_payment_methods`: no inputs. Returns `{ "methods": [...masked], "country" }`.
- `add_payment_method`: `type` (`etransfer`, `eft`, `ach`, `wire`, `zelle`, `uk`, `iban`,
  `intlwire`, `link`, `other`), `country`, `label`, and the type's fields (`email`, `phone`,
  `institution`, `transit`, `routing`, `sortCode`, `account`, `iban`, `bic`, `holder`,
  `accountType`, `bankName`, `bankAddress`, `url`, `text`). Returns it, masked.
- `update_payment_method`: `id` and the fields to change; a field left out, or sent back masked as
  listed, keeps its value. Returns it, masked.
- `remove_payment_method`: `id`, `confirm`. Without `confirm: true` nothing is removed: it returns
  `{ "confirm", "method" }` to ask the user. With it, `{ "deleted": "<id>" }`, and the method
  leaves every client's choice.

A client chooses which print with `update_client`'s `paymentMethods`.

### update_settings

Changes business details.

| Input | Type | Required | Constraints |
|---|---|---|---|
| `name` | string | no, nullable | up to 120 |
| `address` | object or string | no, nullable | `{street, unit?, city, region?, postal?, country?}`; or text, read into the fields; see Addresses in docs/api.md |
| `email` | string | no, nullable | up to 200 |
| `phone` | string | no, nullable | up to 60 |
| `notes` | string | no, nullable | up to 1000 |
| `locale` | string | no, nullable | like `en-CA` or `fr`; the default for clients without one |
| `currency` | string | no, nullable | 3 capital letters |
| `paymentTermsDays` | integer | no, nullable | 0 to 365 |
| `taxes` | `{name, rate, number?}[]` | no, nullable | up to 5 |
| `taxIds` | `{name, number}[]` | no, nullable | up to 5 |
| `hideAmounts` | boolean | no | money shows as •••• in the app, CLI and status line; amounts are `null` in `earnings` and `analytics` |
| `keepChats` | boolean | no | Professional's sync also keeps each new session's chat, encrypted; off stops new uploads |

Returns the settings object.

### list_entries

Work entries in a date range, with your changes applied.

| Input | Type | Required | Constraints |
|---|---|---|---|
| `from` | string | yes | `YYYY-MM-DD` |
| `to` | string | yes | `YYYY-MM-DD` |
| `client` | string | no | a client's name, or `none` for unassigned work |
| `status` | string | no | `billable` (on no invoice yet), `invoiced` or `not-billable` |

Returns `{ "entries": [...] }`. Each entry has a `key` for `update_entry` and `delete_entry`, and
`client`: a name, `false` (not client work) or `null` (unassigned), with `clientHow`: `"you"`,
`"auto"` (its folder's rule), `"computer"` (its computer's answer) or `null`; `invoice`: the
invoice it is on (`{ "id", "number" }`) or `null`. Invoiced work can't be changed: `update_entry`
and `delete_entry` fail with "This work is on invoice <number>." Entry fields are in [api.md](api.md#entries).

### set_computer

Who a computer's work is for. Its sessions without a choice of their own, or a folder rule,
follow it.

| Input | Type | Required | Constraints |
|---|---|---|---|
| `id` | string | yes | an entry's `device` |
| `client` | string, `false` or `null` | yes | a client's name, `"several"`, `false` for not client work, `null` for no answer |

### update_entry

Changes an entry's billed hours, description, billable flag or client.

| Input | Type | Required | Constraints |
|---|---|---|---|
| `key` | string | yes | from `list_entries` |
| `hours` | number | no, nullable | 0 to 24 |
| `description` | string | no, nullable | up to 2000 |
| `billable` | boolean | no, nullable | |
| `client` | string or `false` | no, nullable | see below |
| `folder` | `true` | no | with `client`: also a rule for the session's folder |

Recorded work: `null` on `hours`, `description` or `billable` goes back to what was recorded.
`client` applies to the whole session, every day of it: a client's name, `false` for not client
work, `null` to forget the choice. Work added by hand: `client` is a client's name.

Returns the entry.

### add_entry

Adds work by hand for a client.

| Input | Type | Required | Constraints |
|---|---|---|---|
| `client` | string | yes | an existing client |
| `date` | string | yes | `YYYY-MM-DD` |
| `hours` | number | yes | 0 to 24 |
| `description` | string | yes | up to 2000 |

Returns the new entry, with a key like `m_3f9a2c1b7d4e`.

### delete_entry

Deletes an entry added by hand. Recorded work can't be deleted: the call fails with "recorded work
can't be deleted; set billable: false to keep it off invoices".

| Input | Type | Required |
|---|---|---|
| `key` | string | yes |

Returns `{ "deleted": "<key>" }`.

### earnings

Today's and this (or the previous) billing cycle's work per client and currency: recorded,
billable (and the part added by hand), a status, unbilled and invoiced. Amounts are `null` for
clients without a rate, and for all when `hideAmounts` is on.

| Input | Type | Required |
|---|---|---|
| `client` | string | no |
| `period` | `current` or `previous` | no |

Returns the `GET /v1/earnings` body.

### analytics

Numbers about the work in a range: this billing cycle per client (hours, the part added by hand,
recorded hours, earnings so far, a projection to the cycle's end once 5 days are worked, average
per day worked, days worked, hours per day), and the range's hours and earnings by month, by client
and busiest weekdays. Earnings are before taxes and per currency.

| Input | Type | Required |
|---|---|---|
| `from` | string | yes, `YYYY-MM-DD` |
| `to` | string | yes, `YYYY-MM-DD`, at most 400 days after `from` |
| `client` | string | no |

Returns the `GET /v1/analytics` body.

### list_chats

The chat backups kept on the account (the `keepChats` setting). No inputs.

Returns `{ "chats": [ { "session", "client", "date", "bytes" } ] }`, newest first.

### delete_chat

Deletes one chat backup, now and for good. No computer sends it again.

| Input | Type | Required |
|---|---|---|
| `session` | string | yes, from `list_chats` |
| `confirm` | boolean | no |

Without `confirm: true`, nothing is deleted. The tool returns the chat and asks for confirmation:

```json
{ "confirm": "Nothing was deleted. Ask the user to confirm deleting this chat backup (it can't be undone), then call delete_chat again with confirm: true.",
  "chat": { "session": "claude-code-abc-123", "client": "Northwind", "date": "2026-12-08", "bytes": 48213 } }
```

With `confirm: true`, returns `{ "deleted": "<session>" }`. An unknown session fails with "No such
chat."

### delete_all_chats

Deletes every chat backup, now and for good. With `keepChats` on, only new sessions' chats are
kept after this.

| Input | Type | Required |
|---|---|---|
| `confirm` | boolean | no |

Without `confirm: true`, nothing is deleted:

```json
{ "confirm": "Nothing was deleted. Ask the user to confirm deleting all 3 chat backups (it can't be undone), then call delete_all_chats again with confirm: true.", "count": 3 }
```

With `confirm: true`, returns `{ "deleted": <count> }`.

### report_problem

Sends a problem report to Workstub's team, only when the user asks to. They reply to the
account's email. The agent first runs the helper's `status --json` and passes its
`helper.version`, `helper.os` and `sync.lastError.message`. At most 5 an hour.

| Input | Type | Required | Constraints |
|---|---|---|---|
| `what` | string | yes | 1 to 5000 characters |
| `pluginVersion` | string | no | up to 40 characters |
| `os` | string | no | up to 40 characters |
| `lastSyncError` | string | no | up to 500 characters |

Returns `{ "sent": true }`.

### preview_documents

The lines and totals the documents would have. Nothing is saved or numbered. Free on every account.

| Input | Type | Required | Constraints |
|---|---|---|---|
| `client` | string | yes | |
| `from` | string | yes | `YYYY-MM-DD` |
| `to` | string | yes | `YYYY-MM-DD`, not before `from` |
| `exclude` | string[] | no | entry keys to leave out |
| `make` | string[] | no | any of `timesheet`, `invoice`; default both |
| `files` | boolean | no | also return each document as a PDF |

Returns the summary: `{ "preview": true, "client", "from", "to", "currency", "entries", "excluded",
"hours", "subtotal", "taxes", "total", "lines" }`, and `"endsAfterToday": true` when `to` is after
today (the period isn't over yet: worth telling the user). With `files: true`, `lines` is left out and each
document comes as a resource (`workstub://previews/<name>`). With Professional each file is exactly
what `make_documents` would make (the invoice's number, dates and wording), without the proof;
otherwise PDFs marked PREVIEW on every page, with the number the invoice would get and no proof,
not valid documents. Previewing never advances the invoice counter.

### make_documents

Makes the timesheet (.xlsx) and invoice (PDF) with Workstub's proof. Invoices
get the next number. Work already on a different invoice is left out of both; the same
invoice made again keeps its own. Needs Workstub Professional.

| Input | Type | Required | Constraints |
|---|---|---|---|
| `client` | string | yes | |
| `from` | string | yes | `YYYY-MM-DD` |
| `to` | string | yes | `YYYY-MM-DD`, not before `from` |
| `exclude` | string[] | no | entry keys to leave out |
| `make` | string[] | no | any of `timesheet`, `invoice`; default both |
| `send` | `"me"` | no | also email them to the user |

`send: "me"` emails the three documents to the account's address in one short email. Workstub
never emails clients: the user forwards the documents.

Returns the `document` record as text (see `GET /v1/documents`), with `alreadyInvoiced` (how
many entries were left out) and `endsAfterToday: true` when `to` is after today, then one resource per file at
`workstub://documents/<id>/<name>`: the `.xlsx`, the PDFs, and the invoice's `.json` (used by
`workstub verify`).

Without Professional the call fails with the upgrade message, meant to be shown to the user as is:

```
acme · December 2026 — 12.5 billable hours · $1,250.00 ready to invoice. Your paperwork is ready: upgrade to Professional (US$19/month, cancel anytime) to make the invoice and timesheet from 6 recorded sessions. Your records stay yours. → https://checkout.stripe.com/…
```

Other failures: no such client; no work in the range; no billable work for an invoice; no business
name (for an invoice); `send` other than `"me"`; more than 50 sends today.

To resend documents, as the app's Resend does, call `make_documents` again for the same client and
dates with `send: "me"`: they are made again with every change since, and the invoice keeps its
number.

### reissue_invoice

Reissues an invoice when some of its information was wrong, as the app's Reissue does: makes it
again with the current settings and client details, the same invoice number and the same work
(the entries of its latest issue), with Workstub's proof. Never emailed. Needs Workstub
Professional.

| Input | Type | Required | Constraints |
|---|---|---|---|
| `id` | string | yes | the invoice's document id, from `list_documents` |

Returns the new `document` record as text, with `reissues`: the id of the document it remakes,
then the invoice's PDF and `.json` as resources (`workstub://documents/<id>/<name>`). Fails for an
unknown id, or a document without an invoice ("Only an invoice can be reissued.").

### mark_billed

Marks a client's work in a range as billed when the user invoiced it without Workstub, as the
app's Billed does: its billable work (and a fixed fee's days) counts as invoiced and is locked. No
document file, no number from the invoices' sequence, nothing emailed. Any account.

| Input | Type | Required | Constraints |
|---|---|---|---|
| `client` | string | yes | |
| `from`, `to` | string | yes | `YYYY-MM-DD` |
| `reference` | string | no | at most 60 characters: the user's own invoice number |

Returns `{ document, alreadyInvoiced }`; `document.markedBilled` is `true`, `files` is empty. Fails
when nothing in the range is unbilled.

### unmark_billed

Undoes `mark_billed`: the work is unbilled again. Fails for an invoice made with Workstub.

| Input | Type | Required | Constraints |
|---|---|---|---|
| `id` | string | yes | its document id, from `list_documents` |

### list_documents

The documents made, newest first. No inputs.

Returns the `GET /v1/documents` body: `{ "documents": [ { "id", "made", "client", "from", "to",
"currency", "hours", "total", "number", "files", "reissues"?, "sent"?: { "to", "at" }, "scheduled"?,
"unpaid"?, "pending"? } ] }`. `pending: true`: a fixed-fee invoice whose unpaid time changed since it
was made; `reissue_invoice` deducts it.
`reissues`: on a reissued invoice, the id of the document it remakes; `made` is when.
`scheduled: true` marks documents emailed at the end of the client's billing cycle.

The proof shows a document is unchanged since it was signed and timestamped. It does not show the
work was correct, the hours were justified, or that all work was recorded.
