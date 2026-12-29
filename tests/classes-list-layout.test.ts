import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// 28 Dec 2026: on the Classes list, "37 sold · 2 HRDC reserved · 1 pending"
// ran over the Status column (table cells never wrap by default), the venue
// was cut, and "Class / Course" had a gap from an empty sort-arrow slot.
const src = readFileSync("app/(app)/(crm)/classes/classes-list.tsx", "utf8");
test("the seat summary wraps inside its column", () => {
  assert.match(src, /text-ink-muted text-xs whitespace-normal/);
  assert.match(src, /column="sold"[^>]*\n[^>]*\n[^>]*className="w-44"/);
});
test("a long venue wraps to two lines instead of being cut", () => {
  assert.match(src, /line-clamp-2 break-words/);
});
test("Class / Course shows a sort arrow only when it is sorted", () => {
  assert.match(src, /state === "none" \? "hidden" : "w-3 text-xs"/);
});
