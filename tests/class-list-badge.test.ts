// Dashboard cards and the Classes list show only Full, Cancelled or
// Completed (Shawn, 23 Dec 2026): lib/classes/types.ts classListBadge.
import { test } from "node:test";
import assert from "node:assert/strict";
import { classListBadge } from "../lib/classes/types.ts";

test("class list tag: only Full, Cancelled and Completed", () => {
  assert.equal(classListBadge("draft", 20, 30), null);
  assert.equal(classListBadge("open", 3, 12), null);
  assert.equal(classListBadge("few_seats", 28, 30), null);
  // Full by seats whatever the stored status, a selling draft included.
  assert.equal(classListBadge("draft", 30, 30)?.label, "Full");
  assert.equal(classListBadge("open", 31, 30)?.label, "Full");
  assert.equal(classListBadge("full", 30, 30)?.label, "Full");
  assert.equal(classListBadge("cancelled", 0, 30)?.label, "Cancelled");
  assert.equal(classListBadge("completed", 30, 30)?.label, "Completed");
});
