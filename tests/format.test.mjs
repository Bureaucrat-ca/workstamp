// How the app writes numbers and dates (site/ws/format.js): one English locale, never NaN.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DASH, duration, hours, money, moneyCode, moneyShort, span, uiLocale } from "../site/ws/format.js";

test("the locale is the browser's first English one, else en-CA: never a French or German formatter on an English page", () => {
  assert.equal(uiLocale(["fr-CA", "en-US"]), "en-US");
  assert.equal(uiLocale(["en-IN"]), "en-IN");
  for (const l of [["fr-CA"], ["de-DE"], ["ja-JP"], [], [undefined]]) assert.equal(uiLocale(l), "en-CA", String(l));
});

test("never NaN, Infinity or undefined: a dash", () => {
  for (const v of [NaN, Infinity, -Infinity, undefined, null, "12"]) {
    assert.equal(money(v, "CAD"), DASH);
    assert.equal(moneyCode(v, "CAD"), DASH);
    assert.equal(moneyShort(v, "CAD"), DASH);
    assert.equal(hours(v), DASH);
    assert.equal(duration(v), DASH);
  }
});

test("money with a narrow symbol, the code once when alone; hours and durations apart", () => {
  assert.match(money(1234.5, "CAD"), /^\$1,234\.50$/);
  assert.match(moneyCode(213.75, "USD"), /^\$213\.75 USD$/);
  assert.match(money(5, "XYZ"), /5\.00/, "an unknown currency still prints");
  assert.match(hours(1.25), /^1\.25 h$/);
  assert.equal(duration(1 + 8 / 60), "1h 08m");
  assert.match(span("2026-12-01", "2026-12-14", new Date("2026-12-10T12:00:00")), /^Dec 1\s?–\s?14$/);
});
