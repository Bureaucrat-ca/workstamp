// The recording page says what's never recorded under its own heading: as a two-column table it
// stacked on phones into one list, and "Prompts and replies" read as recorded.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const html = readFileSync(new URL("../site/docs/recording.html", import.meta.url), "utf8");
const listAfter = (heading) => html.split(`<h3>${heading}</h3>`)[1]?.split("</ul>")[0] ?? "";

test("prompts, replies, code and output are listed under Never recorded, not under Recorded", () => {
  for (const s of ["Prompts and replies", "Code and file contents", "Command output"]) {
    assert.ok(listAfter("Never recorded").includes(s), s);
    assert.ok(!listAfter("Recorded").includes(s), s);
  }
  assert.ok(listAfter("Recorded").includes("Which tool ran"));
});
