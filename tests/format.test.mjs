// How the app writes numbers and dates (site/ws/format.js): one English locale, never NaN.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DASH, hours, money, moneyParts, moneyShort, span, uiLocale } from "../site/ws/format.js";

test("the locale is the browser's first English one, else en-CA: never a French or German formatter on an English page", () => {
  assert.equal(uiLocale(["fr-CA", "en-US"]), "en-US");
  assert.equal(uiLocale(["en-IN"]), "en-IN");
  for (const l of [["fr-CA"], ["de-DE"], ["ja-JP"], [], [undefined]]) assert.equal(uiLocale(l), "en-CA", String(l));
});

test("never NaN, Infinity or undefined: a dash", () => {
  for (const v of [NaN, Infinity, -Infinity, undefined, null, "12"]) {
    assert.equal(money(v, "CAD"), DASH);
    assert.equal(moneyShort(v, "CAD"), DASH);
    assert.equal(hours(v), DASH);
  }
});

test("one format per kind: money is symbol, amount and code; every time is decimal hours", () => {
  assert.equal(money(1234.5, "CAD"), "$1,234.50 CAD");
  assert.equal(money(213.75, "USD"), "$213.75 USD");
  assert.equal(money(90, "EUR"), "€90.00 EUR");
  assert.equal(money(30000, "JPY"), "¥30,000 JPY");
  assert.equal(money(298e6, "CAD"), "$298,000,000.00 CAD");
  assert.deepEqual(moneyParts(1234.5, "CAD"), ["$1,234.50", "CAD"]);
  assert.match(money(5, "XYZ"), /^XYZ\s?5\.00$/, "an unknown currency still prints, its code once");
  assert.equal(hours(1.25), "1.25 h");
  assert.equal(hours(8 / 60), "0.13 h", "recorded minutes, the same way");
  assert.equal(hours(0), "0.00 h");
  assert.equal(hours(1234.5), "1,234.50 h");
  assert.match(span("2026-12-01", "2026-12-14", new Date("2026-12-10T12:00:00")), /^Dec 1\s?–\s?14$/);
});
