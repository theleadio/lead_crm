import assert from "node:assert/strict";
import { it } from "node:test";
import {
  planRefundCopies,
  type SpRow,
} from "../lib/sales/payments/refund-copy.ts";

const row = (o: Partial<SpRow>): SpRow => ({
  id: "tx1",
  order_id: "ord1",
  status: "succeeded",
  amount_myr: 734.4,
  refunded_myr: 0,
  currency: "MYR",
  live_mode: true,
  ...o,
});
const charge = (o: object = {}) => ({
  id: "ch_abcdefgh12345678",
  amount: 73440,
  amount_refunded: 10000,
  currency: "myr",
  status: "succeeded",
  paid: true,
  metadata: { orderId: "ord1" },
  ...o,
});

it("a partial Stripe refund the table lacks is raised to that amount", () => {
  const [p] = planRefundCopies([charge()], [row({})]);
  assert.equal(p.action, "raise");
  assert.equal(p.refunded, 100);
  assert.equal(p.status, "partially_refunded");
});

it("a full refund sets the refunded status", () => {
  const [p] = planRefundCopies([charge({ amount_refunded: 73440 })], [row({})]);
  assert.equal(p.status, "refunded");
});

it("never lowers a refund the table already has", () => {
  const [p] = planRefundCopies(
    [charge()],
    [row({ refunded_myr: 734.4, status: "refunded" })],
  );
  assert.equal(p.action, "same");
});

it("uses the paid row when the order also has a failed try", () => {
  const [p] = planRefundCopies(
    [charge()],
    [row({ id: "bad", status: "failed" }), row({})],
  );
  assert.equal(p.rowId, "tx1");
});

it("skips a charge with no order id, another currency, or an amount that differs", () => {
  assert.equal(
    planRefundCopies([charge({ metadata: {} })], [row({})])[0].action,
    "skip",
  );
  assert.equal(
    planRefundCopies([charge({ currency: "usd" })], [row({})])[0].action,
    "skip",
  );
  assert.equal(
    planRefundCopies([charge({ amount: 50000 })], [row({})])[0].action,
    "skip",
  );
});

it("ignores charges with no refund", () => {
  assert.equal(
    planRefundCopies([charge({ amount_refunded: 0 })], [row({})]).length,
    0,
  );
});
