// How an invoice says to pay: the kinds of payment method, the fields each one has, and where
// each kind is offered (the bank's country). Shared by the server (lib/payment.mjs checks and keeps
// them) and the app (Settings, Business, Payment). Words here are the app's (English); the
// invoice's are in lib/i18n.mjs.

// IBAN lengths, by the IBAN's country (SWIFT's IBAN registry). A bank in one of these countries is
// offered IBAN.
export const IBAN_LENGTH = {
  AD: 24, AE: 23, AL: 28, AT: 20, AZ: 28, BA: 20, BE: 16, BG: 22, BH: 22, BI: 27, BR: 29, BY: 28, CH: 21, CR: 22, CY: 28, CZ: 24,
  DE: 22, DJ: 27, DK: 18, DO: 28, EE: 20, EG: 29, ES: 24, FI: 18, FK: 18, FO: 18, FR: 27, GB: 22, GE: 22, GI: 23, GL: 18, GR: 27,
  GT: 28, HR: 21, HU: 28, IE: 22, IL: 23, IQ: 23, IS: 26, IT: 27, JO: 30, KW: 30, KZ: 20, LB: 28, LC: 32, LI: 21, LT: 20, LU: 20,
  LV: 21, LY: 25, MC: 27, MD: 24, ME: 22, MK: 19, MN: 20, MR: 27, MT: 31, MU: 30, NI: 28, NL: 18, NO: 15, OM: 23, PK: 24, PL: 28,
  PS: 29, PT: 25, QA: 29, RO: 24, RS: 22, RU: 33, SA: 24, SC: 31, SD: 18, SE: 24, SI: 19, SK: 24, SM: 27, SO: 23, ST: 25, SV: 28,
  TL: 23, TN: 24, TR: 26, UA: 29, VA: 22, VG: 24, XK: 20, YE: 30,
};

// The fields: the app's label, whether it is sensitive (kept encrypted, shown masked: lib/payment.mjs),
// and the input's hints.
export const FIELDS = {
  email: { label: "Email", sensitive: true, input: { type: "email", maxLength: 200 } },
  phone: { label: "Phone", sensitive: true, input: { type: "tel", maxLength: 30 } },
  institution: { label: "Institution", sensitive: true, input: { inputMode: "numeric", maxLength: 3 } },
  transit: { label: "Transit", sensitive: true, input: { inputMode: "numeric", maxLength: 5 } },
  routing: { label: "Routing number", sensitive: true, input: { inputMode: "numeric", maxLength: 9 } },
  sortCode: { label: "Sort code", sensitive: true, input: { inputMode: "numeric", maxLength: 8 } },
  account: { label: "Account", sensitive: true, input: { maxLength: 40 } },
  iban: { label: "IBAN", sensitive: true, input: { maxLength: 42, autocapitalize: "characters" } },
  holder: { label: "Account holder", sensitive: true, input: { maxLength: 120, autocomplete: "name" } },
  accountType: { label: "Account type", choices: [["checking", "Checking"], ["savings", "Savings"]] },
  bic: { label: "BIC/SWIFT", input: { maxLength: 11, autocapitalize: "characters" } },
  bankName: { label: "Bank name", input: { maxLength: 120 } },
  bankAddress: { label: "Bank address", optional: true, input: { maxLength: 300 } },
  url: { label: "Link", input: { type: "url", maxLength: 500, placeholder: "https://" } },
  text: { label: "Details", sensitive: true, input: { maxLength: 300 } },
};
export const SENSITIVE = Object.keys(FIELDS).filter((k) => FIELDS[k].sensitive);

// The kinds, in the order the app lists them. countries: where the bank must be (null: anywhere).
// oneOf: one of these fields, not both (an e-Transfer goes to an email or a phone).
export const TYPES = {
  etransfer: { name: "Interac e-Transfer", countries: ["CA"], fields: ["email", "phone"], oneOf: ["email", "phone"] },
  eft: { name: "Direct deposit (EFT)", countries: ["CA"], fields: ["institution", "transit", "account", "holder"] },
  ach: { name: "ACH", countries: ["US"], fields: ["routing", "account", "accountType", "holder"] },
  wire: { name: "Wire transfer", countries: ["US"], fields: ["routing", "account", "bankName"] },
  zelle: { name: "Zelle", countries: ["US"], fields: ["email", "phone"], oneOf: ["email", "phone"] },
  uk: { name: "Bank transfer (UK)", countries: ["GB"], fields: ["sortCode", "account", "holder"] },
  iban: { name: "IBAN transfer", countries: Object.keys(IBAN_LENGTH), fields: ["iban", "bic", "holder"] },
  intlwire: { name: "International wire", countries: null, fields: ["bic", "account", "bankName", "bankAddress"] },
  link: { name: "Payment link", countries: null, fields: ["url"] },
  other: { name: "Other", countries: null, fields: ["text"] },
};

// The kinds offered for a bank in this country.
export const typesFor = (country) => Object.keys(TYPES).filter((t) => !TYPES[t].countries || TYPES[t].countries.includes(country));
