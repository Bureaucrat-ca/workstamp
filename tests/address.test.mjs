// Postal addresses (lib/address.mjs): stored as fields (street, unit, city, region, postal,
// country), checked where they come in, and printed in the country's order. One typed before the
// fields existed is read into them as far as it parses; what doesn't parse cleanly stays as typed
// (legacy), printed as typed, never lost.
import assert from "node:assert/strict";
import { test } from "node:test";
import { addressLines, addressOf, checkAddress, fromText, typedLines } from "../lib/address.mjs";

const fail = (m) => { throw new Error(m); };
const check = (v) => checkAddress(v, fail);

test("parsed: a Canadian address on one line, the country and an oddly spaced postal code last", () => {
  assert.deepEqual(fromText("3 Example Dr, Ottawa, Ontario, Canada, K1J6 E3"), { street: "3 Example Dr", city: "Ottawa", region: "ON", postal: "K1J 6E3", country: "CA" });
  assert.deepEqual(fromText("3 Example Dr, Ottawa, ON K1A 0A1"), { street: "3 Example Dr", city: "Ottawa", region: "ON", postal: "K1A 0A1", country: "CA" });
  assert.deepEqual(fromText("12 Rue Principale\nGatineau QC J8X1A1"), { street: "12 Rue Principale", city: "Gatineau", region: "QC", postal: "J8X 1A1", country: "CA" }, "on lines, as the old form's box held it");
  assert.deepEqual(fromText("12 rue Example, Montréal, Québec, H2X 1Y4"), { street: "12 rue Example", city: "Montréal", region: "QC", postal: "H2X 1Y4", country: "CA" }, "a French name");
});

test("parsed: a suite or unit, before or after the street", () => {
  const want = { street: "3 Example Dr", unit: "Suite 4", city: "Ottawa", region: "ON", postal: "K1A 0A1", country: "CA" };
  assert.deepEqual(fromText("3 Example Dr, Suite 4, Ottawa, ON K1A 0A1"), want);
  assert.deepEqual(fromText("Suite 4, 3 Example Dr, Ottawa, ON K1A 0A1"), want);
  assert.deepEqual(fromText("3 Example Dr Suite 4\nOttawa ON K1A 0A1"), want);
  assert.deepEqual(fromText("4-3 Example Dr, Ottawa, ON K1A 0A1"), { ...want, unit: "4" }, "Canada Post's unit-street");
});

test("parsed: a US address, with ZIP or ZIP+4, the country named or not", () => {
  const want = { street: "100 Sample Ave", city: "Springfield", region: "IL", postal: "62701", country: "US" };
  assert.deepEqual(fromText("100 Sample Ave, Springfield, IL 62701"), want);
  assert.deepEqual(fromText("100 Sample Ave, Springfield, IL 62701, United States"), want);
  assert.deepEqual(fromText("100 Sample Ave, Springfield, Illinois, 62701-1234, USA"), { ...want, postal: "62701-1234" });
});

test("parsed: another country's address, its postal code before the city", () => {
  assert.deepEqual(fromText("Calle Ejemplo 5, 28013 Madrid, España"), { street: "Calle Ejemplo 5", city: "Madrid", postal: "28013", country: "ES" });
  assert.deepEqual(fromText("Musterstraße 1, 10115 Berlin, Germany"), { street: "Musterstraße 1", city: "Berlin", postal: "10115", country: "DE" });
});

test("not parsed cleanly: kept as typed (legacy), with the fields found so far", () => {
  assert.deepEqual(fromText("3 Example Dr Ottawa"), { legacy: "3 Example Dr Ottawa" });
  assert.deepEqual(fromText("3 Example Dr, Ottawa, ON"), { street: "3 Example Dr", city: "Ottawa", region: "ON", country: "CA", legacy: "3 Example Dr, Ottawa, ON" }, "no postal code");
  const named = "Alderbrook Market Ltd.\n400 King Street West\nToronto ON M5V 1K4";
  assert.deepEqual(fromText(named), { city: "Toronto", region: "ON", postal: "M5V 1K4", country: "CA", legacy: named }, "a line too many: the street isn't guessed");
});

test("checked: fields normalised, a string parsed the same way, what doesn't parse kept as typed, empty is none", () => {
  assert.deepEqual(check({ street: " 3 Example Dr ", city: "Ottawa", region: "on", postal: "k1a0a1" }), { street: "3 Example Dr", city: "Ottawa", region: "ON", postal: "K1A 0A1", country: "CA" }, "Canada by default; the postal code upper case with one space");
  assert.deepEqual(check({ street: "100 Sample Ave", unit: "Apt 2", city: "Washington", region: "DC", postal: "20001-1234", country: "us" }), { street: "100 Sample Ave", unit: "Apt 2", city: "Washington", region: "DC", postal: "20001-1234", country: "US" });
  assert.deepEqual(check({ street: "Calle Ejemplo 5", city: "Madrid", region: "", postal: "28013", country: "ES" }), { street: "Calle Ejemplo 5", city: "Madrid", postal: "28013", country: "ES" });
  assert.deepEqual(check("3 Example Dr, Ottawa, ON K1A 0A1"), { street: "3 Example Dr", city: "Ottawa", region: "ON", postal: "K1A 0A1", country: "CA" });
  assert.equal(check("Somewhere over the rainbow"), "Somewhere over the rainbow");
  assert.equal(check({ legacy: "Somewhere over the rainbow", city: "x" }), "Somewhere over the rainbow", "sent back as read: kept as typed");
  for (const none of ["", "  ", { street: "", unit: "", city: "", region: "", postal: "" }]) assert.equal(check(none), null);
});

test("refused, with why", () => {
  const bad = [
    [{ street: "3 Example Dr", city: "Ottawa", region: "ON", postal: "12345" }, /Canadian postal code.*K1A 0A1/],
    [{ street: "3 Example Dr", city: "Ottawa", region: "XX", postal: "K1A 0A1" }, /province or territory/],
    [{ street: "3 Example Dr", city: "Ottawa", postal: "K1A 0A1" }, /province or territory/],
    [{ street: "1 Main", city: "Austin", region: "ON", postal: "73301", country: "US" }, /state/],
    [{ street: "1 Main", city: "Austin", region: "TX", postal: "7330", country: "US" }, /ZIP code/],
    [{ city: "Ottawa", region: "ON", postal: "K1A 0A1" }, /street/],
    [{ street: "1 Main", region: "ON", postal: "K1A 0A1" }, /city/],
    [{ street: "1 Main", city: "Paris", country: "ZZ" }, /country/],
    [{ street: "1 Main", city: "Paris", country: "FR", postal: "x".repeat(21) }, /postal code is too long/],
    [{ street: "1 Main", city: "Paris", country: "FR", floor: 2 }, /unknown field.*floor/],
    [{ street: 3, city: "Paris", country: "FR" }, /street must be text/],
    ["x".repeat(401), /too long/],
    [42, /address/],
  ];
  for (const [v, why] of bad) assert.throws(() => check(v), why, JSON.stringify(v));
});

test("read back: fields as they are; one stored as typed, as far as it parses", () => {
  const a = { street: "3 Example Dr", city: "Ottawa", region: "ON", postal: "K1A 0A1", country: "CA" };
  assert.deepEqual(addressOf(a), a);
  assert.deepEqual(addressOf("3 Example Dr, Ottawa, ON K1A 0A1"), a, "typed before the fields, parsed");
  assert.deepEqual(addressOf("3 Example Dr Ottawa"), { legacy: "3 Example Dr Ottawa" });
  assert.equal(addressOf(undefined), undefined);
  assert.equal(addressOf(""), undefined);
});

test("printed in the country's order; the country only when it isn't the other party's", () => {
  const ca = { street: "3 Example Dr", unit: "Suite 4", city: "Ottawa", region: "ON", postal: "K1J 6E3", country: "CA" };
  assert.deepEqual(addressLines(ca, { other: "CA" }), ["3 Example Dr, Suite 4", "Ottawa ON K1J 6E3"]);
  assert.deepEqual(addressLines({ ...ca, unit: "4" }, { other: "CA" }), ["4-3 Example Dr", "Ottawa ON K1J 6E3"], "Canada Post's unit-street");
  assert.deepEqual(addressLines(ca, { other: "US" }), ["3 Example Dr, Suite 4", "Ottawa ON K1J 6E3", "Canada"]);
  const us = { street: "100 Sample Ave", city: "Springfield", region: "IL", postal: "62701", country: "US" };
  assert.deepEqual(addressLines(us, { other: "CA" }), ["100 Sample Ave", "Springfield, IL 62701", "United States"]);
  assert.deepEqual(addressLines(us, { other: "CA", locale: "fr-CA" }).at(-1), "États-Unis", "the country in the document's language");
  assert.deepEqual(addressLines(us, { other: "US" }), ["100 Sample Ave", "Springfield, IL 62701"]);
  assert.deepEqual(addressLines({ street: "Calle Ejemplo 5", city: "Madrid", postal: "28013", country: "ES" }, { other: "CA" }), ["Calle Ejemplo 5", "28013 Madrid", "Spain"]);
  assert.deepEqual(addressLines("12 Rue Example\nSomewhere"), ["12 Rue Example", "Somewhere"], "kept as typed: printed as typed");
  assert.deepEqual(addressLines("3 Example Dr, Ottawa, ON K1A 0A1", { other: "CA" }), ["3 Example Dr", "Ottawa ON K1A 0A1"], "typed before, parsed: printed like the fields");
  assert.deepEqual(addressLines(undefined), []);
});

test("typed lines: kept as typed; one line with commas split into the street, the city line and a country", () => {
  assert.deepEqual(typedLines("12 Rue Example\nGatineau QC"), ["12 Rue Example", "Gatineau QC"]);
  assert.deepEqual(typedLines("3 Example Dr, Ottawa, ON"), ["3 Example Dr", "Ottawa, ON"]);
  assert.deepEqual(typedLines("3 Example Dr Ottawa ON"), ["3 Example Dr Ottawa ON"]);
  assert.deepEqual(typedLines(""), []);
});
