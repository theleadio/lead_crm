import test from "node:test";
import assert from "node:assert/strict";
import { groupIncludedText } from "../lib/enrolments/payment-status-label.ts";

test("a covered RM0 seat reads 'Included in group payment', with the buyer's name when known", () => {
  assert.equal(
    groupIncludedText("0.00", "covered", "Lee Yen"),
    "Included in group payment (Lee Yen)",
  );
  assert.equal(
    groupIncludedText("0", "covered", null),
    "Included in group payment",
  );
});

test("anything else keeps its own text: a price, a missing price, another status", () => {
  assert.equal(groupIncludedText("380.00", "covered", "Lee Yen"), null);
  assert.equal(groupIncludedText(null, "covered", "Lee Yen"), null);
  assert.equal(groupIncludedText("0.00", "unpaid", "Lee Yen"), null);
  assert.equal(groupIncludedText("0.00", null, "Lee Yen"), null);
});
