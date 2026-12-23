// The three words Finance follows a seat by on an HRDC deal (22 Dec 2026).
import { test } from "node:test";
import assert from "node:assert/strict";
import { hrdcSeatLabel } from "../lib/deals/format.ts";

test("HRDC seat label", () => {
  assert.equal(
    hrdcSeatLabel("payment_pending", "quotation_sent"),
    "Payment pending",
  );
  assert.equal(hrdcSeatLabel("payment_pending", "approved"), "Confirmed");
  assert.equal(hrdcSeatLabel("reserved", "approved"), "Confirmed");
  assert.equal(hrdcSeatLabel("onboarded", "quotation_sent"), "Confirmed");
  assert.equal(hrdcSeatLabel("attended", "approved"), "Attended");
  // The class sync sets `completed`; it doesn't prove anyone turned up.
  assert.equal(hrdcSeatLabel("completed", "approved"), "Class finished");
  assert.equal(hrdcSeatLabel("attended", "claim"), "Claim");
  assert.equal(hrdcSeatLabel("attended", "won"), "Claim");
  // Someone who left or never came is not part of the claim.
  assert.equal(hrdcSeatLabel("cancelled", "claim"), "Cancelled");
  assert.equal(hrdcSeatLabel("no_show", "claim"), "No show");
  assert.equal(hrdcSeatLabel("refunded", "won"), "Refunded");
  assert.equal(hrdcSeatLabel("transferred", "claim"), "Transferred");
});
