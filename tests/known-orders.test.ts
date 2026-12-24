import assert from "node:assert/strict";
import { test } from "node:test";
import { splitKnownOrders } from "../lib/jobs/known-orders.ts";

const lines = [
  "order aaaa1111bbbb: product not in the list",
  "order cccc2222dddd: product not in the list",
];

test("known orders are listed but not counted as new", () => {
  const r = splitKnownOrders(lines, "aaaa1111, zzzz9999");
  assert.deepEqual(r.known, [lines[0]]);
  assert.deepEqual(r.unknown, [lines[1]]);
});

test("nothing is known when the variable is empty or too short", () => {
  assert.equal(splitKnownOrders(lines, undefined).unknown.length, 2);
  assert.equal(splitKnownOrders(lines, "aaaa").unknown.length, 2);
});
