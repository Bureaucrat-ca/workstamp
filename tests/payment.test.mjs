// Payment methods (lib/payment.mjs): checked where they come in, by the bank's country; sensitive
// values masked everywhere but the PDF; printed on the invoice in its language. Every number here
// is made up (checksums computed, never a real bank's).
import assert from "node:assert/strict";
import { test } from "node:test";
import { abaValid, bicValid, ibanValid, mask, maskedOf, parseMethod, paymentLines, sortCode } from "../lib/payment.mjs";
import { Invalid } from "../lib/book.mjs";
import { typesFor } from "../site/ws/paytypes.js";

const refused = (fn, re) => assert.throws(fn, (e) => e instanceof Invalid && (!re || re.test(e.message)));

test("ABA routing numbers: 9 digits whose weighted sum (3, 7, 1) is a multiple of 10", () => {
  assert.ok(abaValid("999999992"));
  assert.ok(abaValid("123456780"));
  for (const bad of ["999999993", "123456789", "99999999", "9999999920", "99999999a", "", null]) assert.ok(!abaValid(bad), String(bad));
});

test("IBANs: the mod-97 checksum and the length of the IBAN's country", () => {
  for (const ok of ["DE89370400440532013000", "DE89 3704 0044 0532 0130 00", "GB82WEST12345698765432", "fr1420041010050500013m02606"]) assert.ok(ibanValid(ok), ok);
  assert.ok(!ibanValid("DE88370400440532013000"), "a digit off: the checksum fails");
  assert.ok(!ibanValid("DE8937040044053201300"), "one character short for Germany");
  assert.ok(!ibanValid("DE893704004405320130001"), "one long");
  assert.ok(!ibanValid("ZZ89370400440532013000"), "not an IBAN country");
  assert.ok(!ibanValid("DE89-3704"), "not alphanumeric");
});

test("UK sort codes: 6 digits in any spacing, written 12-34-56", () => {
  for (const s of ["12-34-56", "123456", "12 34 56", " 12-34-56 "]) assert.equal(sortCode(s), "12-34-56", s);
  for (const s of ["12345", "1234567", "12-34-5a", ""]) assert.equal(sortCode(s), null, s);
});

test("BIC/SWIFT: 8 or 11 characters, a real country in the middle", () => {
  for (const ok of ["FAKECAX1", "FAKEDEX1XXX", "fakegb2l"]) assert.ok(bicValid(ok), ok);
  for (const bad of ["FAKECAX", "FAKECAX1XX", "FAKEZZX1", "FAK1CAX1", ""]) assert.ok(!bicValid(bad), bad);
});

test("the kinds offered follow the bank's country", () => {
  assert.deepEqual(typesFor("CA"), ["etransfer", "eft", "intlwire", "link", "other"]);
  assert.deepEqual(typesFor("US"), ["ach", "wire", "zelle", "intlwire", "link", "other"]);
  assert.deepEqual(typesFor("GB"), ["uk", "iban", "intlwire", "link", "other"]);
  assert.deepEqual(typesFor("DE"), ["iban", "intlwire", "link", "other"]);
  assert.deepEqual(typesFor("JP"), ["intlwire", "link", "other"]);
  refused(() => parseMethod({ type: "eft", country: "US", institution: "999", transit: "12345", account: "1234567", holder: "Jo" }), /isn't offered for a bank in US/);
  refused(() => parseMethod({ type: "ach", routing: "999999992", account: "1234", accountType: "checking", holder: "Jo" }, { country: "CA" }), /isn't offered/);
  // The country defaults to your business's.
  assert.equal(parseMethod({ type: "zelle", email: "pay@example.com" }, { country: "US" }).country, "US");
  refused(() => parseMethod({ type: "wat" }), /type must be one of/);
});

test("Canada's direct deposit: institution 3 digits, transit 5, account 7 to 12, a holder", () => {
  const ok = { type: "eft", country: "CA", institution: "999", transit: "12345", account: "1234567053", holder: "Jordan Sample" };
  const m = parseMethod(ok);
  assert.deepEqual(m.secrets, { institution: "999", transit: "12345", account: "1234567053", holder: "Jordan Sample" });
  assert.equal(parseMethod({ ...ok, account: "1234567", transit: "12 345" }).secrets.transit, "12345", "spaces aren't digits");
  assert.ok(parseMethod({ ...ok, account: "123456789012" }));
  refused(() => parseMethod({ ...ok, institution: "99" }), /institution must be 3 digits/);
  refused(() => parseMethod({ ...ok, institution: "9999" }), /institution must be 3 digits/);
  refused(() => parseMethod({ ...ok, transit: "1234" }), /transit must be 5 digits/);
  refused(() => parseMethod({ ...ok, account: "123456" }), /account must be 7 to 12 digits/);
  refused(() => parseMethod({ ...ok, account: "1234567890123" }), /account must be 7 to 12 digits/);
  refused(() => parseMethod({ ...ok, holder: undefined }), /needs holder/);
});

test("the US: ACH (routing checksum, account 4 to 17, checking or savings), wire, Zelle", () => {
  const ach = { type: "ach", country: "US", routing: "999999992", account: "123456789", accountType: "checking", holder: "Jordan Sample" };
  assert.equal(parseMethod(ach).plain.accountType, "checking");
  refused(() => parseMethod({ ...ach, routing: "999999993" }), /routing number isn't valid/);
  refused(() => parseMethod({ ...ach, account: "123" }), /account must be 4 to 17 digits/);
  refused(() => parseMethod({ ...ach, accountType: "gold" }), /accountType must be checking or savings/);
  assert.equal(parseMethod({ type: "wire", country: "US", routing: "999999992", account: "1234", bankName: "Sample Bank" }).plain.bankName, "Sample Bank");
  assert.equal(parseMethod({ type: "zelle", country: "US", phone: "(555) 010-0142" }).secrets.phone, "5550100142");
});

test("e-Transfer and Zelle: an email or a phone, not both, not neither", () => {
  assert.equal(parseMethod({ type: "etransfer", country: "CA", email: "pay@example.com" }).secrets.email, "pay@example.com");
  refused(() => parseMethod({ type: "etransfer", country: "CA" }), /needs email or phone/);
  refused(() => parseMethod({ type: "etransfer", country: "CA", email: "pay@example.com", phone: "6135550142" }), /email or phone, not both/);
  refused(() => parseMethod({ type: "etransfer", country: "CA", email: "not an email" }), /email must be an email address/);
  refused(() => parseMethod({ type: "etransfer", country: "CA", phone: "12" }), /phone must be/);
});

test("the UK and IBAN countries", () => {
  assert.equal(parseMethod({ type: "uk", country: "GB", sortCode: "123456", account: "12345678", holder: "Jo Sample" }).secrets.sortCode, "12-34-56");
  refused(() => parseMethod({ type: "uk", country: "GB", sortCode: "12345", account: "12345678", holder: "Jo" }), /sort code must be 6 digits/);
  refused(() => parseMethod({ type: "uk", country: "GB", sortCode: "123456", account: "1234567", holder: "Jo" }), /account must be 8 digits/);
  const iban = parseMethod({ type: "iban", country: "DE", iban: "de89 3704 0044 0532 0130 00", bic: "fakedex1xxx", holder: "Jo Sample" });
  assert.equal(iban.secrets.iban, "DE89370400440532013000");
  assert.equal(iban.plain.bic, "FAKEDEX1XXX");
  refused(() => parseMethod({ type: "iban", country: "DE", iban: "DE88370400440532013000", bic: "FAKEDEX1", holder: "Jo" }), /IBAN isn't valid/);
  refused(() => parseMethod({ type: "iban", country: "DE", iban: "DE89370400440532013000", bic: "FAKE", holder: "Jo" }), /BIC must be 8 or 11/);
});

test("anywhere: an international wire, a payment link (https only), other text", () => {
  const w = parseMethod({ type: "intlwire", country: "JP", bic: "FAKEJPX1", account: "GB82 WEST 1234 5698 7654 32", bankName: "Sample Bank", bankAddress: "1 Sample St, Tokyo" });
  assert.equal(w.secrets.account, "GB82WEST12345698765432", "an IBAN as the account");
  assert.equal(w.plain.bankAddress, "1 Sample St, Tokyo");
  refused(() => parseMethod({ type: "intlwire", country: "JP", bic: "FAKEJPX1", account: "GB82WEST12345698765431", bankName: "B" }), /account isn't a valid IBAN/);
  assert.equal(parseMethod({ type: "link", country: "CA", url: "https://buy.stripe.com/test_00000000" }).plain.url, "https://buy.stripe.com/test_00000000");
  for (const url of ["http://pay.example.com", "javascript:alert(1)", "https://user:pw@pay.example.com/", "pay.example.com", "https://localhost/x"]) refused(() => parseMethod({ type: "link", url }, { country: "CA" }), /link must be an https address/);
  assert.equal(parseMethod({ type: "other", text: "Cheque to Sample Consulting" }, { country: "CA" }).secrets.text, "Cheque to Sample Consulting");
  refused(() => parseMethod({ type: "other", text: "x".repeat(301) }, { country: "CA" }), /text is too long/);
  refused(() => parseMethod({ type: "link", url: "https://pay.example.com", label: "x".repeat(61) }, { country: "CA" }), /label is too long/);
  refused(() => parseMethod({ type: "link", url: "https://pay.example.com", iban: "DE89370400440532013000" }, { country: "CA" }), /unknown field.*iban/);
});

test("what's refused never says the value: an error can be shown, logged or read by an agent", () => {
  const values = { institution: "98", transit: "8765", account: "87654", routing: "876543219", iban: "DE00876543210987654321", sortCode: "87654", email: "87654321", phone: "876" };
  const tries = [
    { type: "eft", country: "CA", institution: values.institution, transit: "12345", account: "1234567", holder: "Jo" },
    { type: "eft", country: "CA", institution: "999", transit: values.transit, account: "1234567", holder: "Jo" },
    { type: "eft", country: "CA", institution: "999", transit: "12345", account: values.account, holder: "Jo" },
    { type: "ach", country: "US", routing: values.routing, account: "1234", accountType: "checking", holder: "Jo" },
    { type: "iban", country: "DE", iban: values.iban, bic: "FAKEDEX1", holder: "Jo" },
    { type: "uk", country: "GB", sortCode: values.sortCode, account: "12345678", holder: "Jo" },
    { type: "zelle", country: "US", email: values.email },
    { type: "zelle", country: "US", phone: values.phone },
  ];
  for (const body of tries) {
    let message = "";
    try { parseMethod(body); } catch (e) { message = e.message; }
    assert.ok(message, JSON.stringify(body));
    for (const v of Object.values(values)) assert.ok(!message.includes(v), `${message} says ${v}`);
  }
});

test("masking: the last 3 characters of a value of 7 or more, else nothing", () => {
  assert.equal(mask("1234567053"), "•••053");
  assert.equal(mask("DE89370400440532013000"), "•••000");
  assert.equal(mask("999"), "•••");
  assert.equal(mask("12345"), "•••");
  assert.equal(mask("12-34-56"), "•••");
});

test("a method as the app, the API and the agent see it: masked values and the plain fields, nothing else", () => {
  const stored = { id: "pm_1", type: "eft", country: "CA", label: "Business", sealed: { institution: { k: "a", v: "x", last: "" }, transit: { k: "a", v: "y", last: "" }, account: { k: "a", v: "z", last: "053" }, holder: { k: "a", v: "w", last: "ple" } }, added: "2026-12-14T10:00:00.000Z", changed: "2026-12-14T10:00:00.000Z" };
  assert.deepEqual(maskedOf(stored), { id: "pm_1", type: "eft", country: "CA", label: "Business", institution: "•••", transit: "•••", account: "•••053", holder: "•••ple", added: stored.added, changed: stored.changed });
});

test("changing a method: a field sent back masked keeps its value; a new one replaces it; the type stays", () => {
  const old = { id: "pm_1", type: "eft", country: "CA", sealed: { institution: { last: "" }, transit: { last: "" }, account: { last: "053" }, holder: { last: "ple" } } };
  const m = parseMethod({ institution: "•••", transit: "•••", account: "•••053", holder: "Jordan Other", label: "Main" }, { old });
  assert.deepEqual(m.secrets, { holder: "Jordan Other" });
  assert.deepEqual(m.kept.sort(), ["account", "institution", "transit"]);
  assert.equal(m.plain.label, "Main");
  assert.deepEqual(parseMethod({}, { old }).kept.sort(), ["account", "holder", "institution", "transit"], "fields left out are kept");
  refused(() => parseMethod({ account: "•••999" }, { old }), /account: type the whole number/);
  refused(() => parseMethod({ type: "ach" }, { old }), /type can't change/);
  refused(() => parseMethod({ country: "US" }, { old }), /country can't change/);
  refused(() => parseMethod({ holder: null }, { old }), /needs holder/);
});

test("the invoice's lines for each kind, in English, French and Spanish, with the full values", () => {
  const eft = { type: "eft", country: "CA", institution: "999", transit: "12345", account: "1234567053", holder: "Jordan Sample" };
  assert.deepEqual(paymentLines(eft, "en-CA"), { title: "Direct deposit (EFT)", lines: [{ text: "Institution 999 · Transit 12345 · Account 1234567053" }, { label: "Account holder: ", text: "Jordan Sample" }] });
  assert.deepEqual(paymentLines(eft, "fr-CA").title, "Dépôt direct (TEF)");
  assert.deepEqual(paymentLines(eft, "fr-CA").lines[0].text, "Institution 999 · Transit 12345 · Compte 1234567053");
  assert.deepEqual(paymentLines(eft, "es-MX").lines[1], { label: "Titular de la cuenta: ", text: "Jordan Sample" });
  assert.deepEqual(paymentLines({ type: "etransfer", email: "pay@example.com" }, "en-CA"), { title: null, lines: [{ label: "Interac e-Transfer: ", text: "pay@example.com", strong: true }] });
  assert.deepEqual(paymentLines({ type: "zelle", phone: "5550100142" }, "en-US").lines, [{ label: "Zelle: ", text: "555-010-0142", strong: true }]);
  assert.deepEqual(paymentLines({ type: "ach", routing: "999999992", account: "123456789", accountType: "savings", holder: "Jo" }, "en-US").lines[0].text, "Routing 999999992 · Account 123456789 (savings)");
  assert.deepEqual(paymentLines({ type: "ach", routing: "999999992", account: "123456789", accountType: "checking", holder: "Jo" }, "es-ES").lines[0].text, "Ruta (ABA) 999999992 · Cuenta 123456789 (corriente)");
  assert.deepEqual(paymentLines({ type: "iban", iban: "DE89370400440532013000", bic: "FAKEDEX1XXX", holder: "Jo" }, "en-CA").lines[0].text, "IBAN DE89 3704 0044 0532 0130 00 · BIC FAKEDEX1XXX");
  assert.deepEqual(paymentLines({ type: "uk", sortCode: "12-34-56", account: "12345678", holder: "Jo" }, "en-GB").lines[0].text, "Sort code 12-34-56 · Account 12345678");
  assert.deepEqual(paymentLines({ type: "link", url: "https://buy.stripe.com/test_0" }, "en-CA"), { title: null, lines: [{ label: "Pay online: ", text: "https://buy.stripe.com/test_0", url: "https://buy.stripe.com/test_0", strong: true }] });
  assert.deepEqual(paymentLines({ type: "link", url: "https://buy.stripe.com/test_0" }, "fr-CA").lines[0].label, "Payer en ligne : ");
  assert.deepEqual(paymentLines({ type: "link", url: "https://buy.stripe.com/test_0" }, "es-ES").lines[0].label, "Pagar en línea: ");
  assert.deepEqual(paymentLines({ type: "intlwire", bic: "FAKEJPX1", account: "1234", bankName: "Sample Bank", bankAddress: "1 Sample St" }, "en-CA"), { title: "International wire transfer", lines: [{ text: "SWIFT/BIC FAKEJPX1 · Account 1234" }, { label: "Bank: ", text: "Sample Bank, 1 Sample St" }] });
  assert.deepEqual(paymentLines({ type: "other", text: "Cheque to\nSample Consulting" }, "en-CA"), { title: null, lines: [{ text: "Cheque to" }, { text: "Sample Consulting" }] });
});
