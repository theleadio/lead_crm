// The total under a person's Enrolments, and the "No value set" label.
import { test } from "node:test";
import assert from "node:assert/strict";
import { enrolmentTotal } from "../lib/people/enrolment-total.ts";
import { dealValueLabel } from "../lib/format/money.ts";

test("total adds confirmed, onboarded, attended and completed seats only", () => {
  const t = enrolmentTotal([
    { status: "confirmed", pricePaidMyr: "780.00" },
    { status: "confirmed", pricePaidMyr: "2916.00" },
    { status: "completed", pricePaidMyr: "3456.00" },
    { status: "reserved", pricePaidMyr: "100.00" },
    { status: "payment_pending", pricePaidMyr: "50.50" },
    { status: "cancelled", pricePaidMyr: "999.00" },
    { status: "refunded", pricePaidMyr: "999.00" },
    { status: "transferred", pricePaidMyr: "999.00" },
    { status: "no_show", pricePaidMyr: "999.00" },
  ]);
  assert.equal(t.total, "7152.00");
  assert.equal(t.counted, 3);
  assert.equal(t.pending, 2);
  assert.equal(t.pendingTotal, "150.50");
  assert.equal(t.leftOut, 4);
  assert.equal(t.noPrice, 0);
});

test("a counted seat with no price adds nothing and is reported", () => {
  const t = enrolmentTotal([
    { status: "confirmed", pricePaidMyr: null },
    { status: "attended", pricePaidMyr: "10.10" },
    { status: "attended", pricePaidMyr: "0.20" },
  ]);
  assert.equal(t.total, "10.30");
  assert.equal(t.noPrice, 1);
});

test("no seats gives a zero total with nothing counted", () => {
  const t = enrolmentTotal([]);
  assert.equal(t.total, "0.00");
  assert.equal(t.counted, 0);
});

test("a deal with no value or a value of 0 says No value set", () => {
  assert.equal(dealValueLabel(null), "No value set");
  assert.equal(dealValueLabel(undefined), "No value set");
  assert.equal(dealValueLabel(""), "No value set");
  assert.equal(dealValueLabel("0.00"), "No value set");
  assert.equal(dealValueLabel("0"), "No value set");
  assert.equal(dealValueLabel("780.00"), "RM780.00");
});
