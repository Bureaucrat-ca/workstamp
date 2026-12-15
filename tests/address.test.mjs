// Addresses as a postal address (lib/address.mjs): typed line breaks kept; one line with commas
// split into the street, then "City, Province Postal code", then any country. What is stored
// never changes: this is only how documents print it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { addressLines } from "../lib/address.mjs";

test("one line with commas: the street, then the city, province and postal code (Canadian style)", () => {
  assert.deepEqual(addressLines("3 Example Dr, Ottawa, ON K1A 0A1"), ["3 Example Dr", "Ottawa, ON K1A 0A1"]);
  assert.deepEqual(addressLines("3 Example Dr, Ottawa, ON, K1A 0A1"), ["3 Example Dr", "Ottawa, ON K1A 0A1"], "a comma before the postal code too");
  assert.deepEqual(addressLines("  3 Example Dr ,Ottawa,  ON K1A0A1 "), ["3 Example Dr", "Ottawa, ON K1A0A1"], "spaces trimmed");
});

test("US style: City, ST 12345 (and ZIP+4)", () => {
  assert.deepEqual(addressLines("100 Sample Ave, Springfield, IL 62701"), ["100 Sample Ave", "Springfield, IL 62701"]);
  assert.deepEqual(addressLines("100 Sample Ave, Springfield, IL, 62701-1234"), ["100 Sample Ave", "Springfield, IL 62701-1234"]);
});

test("a unit number stays with its street", () => {
  assert.deepEqual(addressLines("3 Example Dr, Suite 4, Ottawa, ON K1A 0A1"), ["3 Example Dr, Suite 4", "Ottawa, ON K1A 0A1"]);
  assert.deepEqual(addressLines("Suite 4, 3 Example Dr, Ottawa, ON K1A 0A1"), ["Suite 4, 3 Example Dr", "Ottawa, ON K1A 0A1"]);
});

test("a trailing country goes on its own line", () => {
  assert.deepEqual(addressLines("3 Example Dr, Ottawa, ON K1A 0A1, Canada"), ["3 Example Dr", "Ottawa, ON K1A 0A1", "Canada"]);
  assert.deepEqual(addressLines("100 Sample Ave, Springfield, IL 62701, United States"), ["100 Sample Ave", "Springfield, IL 62701", "United States"]);
  assert.deepEqual(addressLines("Calle Ejemplo 5, 28013 Madrid, España"), ["Calle Ejemplo 5", "28013 Madrid", "España"], "a postal code before the city");
});

test("typed on several lines: kept as typed, blank lines dropped", () => {
  assert.deepEqual(addressLines("12 Rue Example\nGatineau QC J8X 1A1"), ["12 Rue Example", "Gatineau QC J8X 1A1"]);
  assert.deepEqual(addressLines("3 Example Dr, Suite 4\r\n\nOttawa, ON K1A 0A1\n"), ["3 Example Dr, Suite 4", "Ottawa, ON K1A 0A1"], "commas inside a typed line stay");
});

test("no commas, or nothing to split: one line as typed", () => {
  assert.deepEqual(addressLines("3 Example Dr Ottawa ON K1A 0A1"), ["3 Example Dr Ottawa ON K1A 0A1"]);
  assert.deepEqual(addressLines("Ottawa, ON K1A 0A1"), ["Ottawa, ON K1A 0A1"]);
  assert.deepEqual(addressLines("3 Example Dr, Ottawa, ON"), ["3 Example Dr", "Ottawa, ON"]);
  assert.deepEqual(addressLines(""), []);
  assert.deepEqual(addressLines(undefined), []);
});
