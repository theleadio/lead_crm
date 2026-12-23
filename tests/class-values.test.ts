import assert from "node:assert/strict";
import { test } from "node:test";
import {
  classTokenCodes,
  formatClassDates,
  formatClassPrice,
  formatClassTime,
} from "../lib/sales/sites/class-values.ts";
import { applyValues } from "../lib/sales/sites/custom-values.ts";

test("class dates read like the landing pages", () => {
  assert.equal(
    formatClassDates("2026-12-14", "2026-12-15"),
    "14 - 15 December 2026 (Mon, Tue)",
  );
  assert.equal(
    formatClassDates("2026-12-29", "2026-12-29"),
    "29 December 2026 (Tue)",
  );
  assert.equal(
    formatClassDates("2026-12-30", "2027-01-02"),
    "30 December 2026 - 2 January 2027 (Wed - Sat)",
  );
});

test("class times and prices", () => {
  assert.equal(formatClassTime("09:00", "17:00"), "9AM - 5PM");
  assert.equal(formatClassTime("09:30", "12:00"), "9:30AM - 12PM");
  assert.equal(formatClassTime(null, null), "");
  assert.equal(formatClassPrice("3456.00"), "RM3,456");
  assert.equal(formatClassPrice("734.40"), "RM734.40");
  assert.equal(formatClassPrice("0.00"), "Free");
  assert.equal(formatClassPrice(null), "");
});

test("class tokens are found and filled, other tokens still work", () => {
  const html =
    "<p>{{class:claude-ai-mastery-2026-12-29-en:date}} at {{venue_x}} {{class:nope-2026-01-01-en:price}}</p>";
  assert.deepEqual(classTokenCodes(html), [
    "claude-ai-mastery-2026-12-29-en",
    "nope-2026-01-01-en",
  ]);
  const values = new Map([
    ["class:claude-ai-mastery-2026-12-29-en:date", "29 December 2026 (Tue)"],
    ["venue_x", "AI365 <Hub>"],
  ]);
  assert.equal(
    applyValues(html, values),
    "<p>29 December 2026 (Tue) at AI365 &lt;Hub&gt; </p>",
  );
});
