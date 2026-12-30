import test from "node:test";
import assert from "node:assert/strict";
import { billingLines, bracketsOpen } from "../lib/quotations/address.ts";

test("bill to: nothing printed twice, no dash line", () => {
  assert.deepEqual(
    billingLines({
      street: "No. 12, Jalan Contoh, 62100 Putrajaya, Malaysia.",
      postcode: "62100",
      city: "Putrajaya",
      state: "-",
    }),
    ["No. 12, Jalan Contoh, 62100 Putrajaya, Malaysia."],
  );
  assert.deepEqual(
    billingLines({
      street: "1 Jalan Kuala Lumpur",
      postcode: "50000",
      city: "Kuala Lumpur",
      state: "WP",
    }),
    ["1 Jalan Kuala Lumpur", "50000 Kuala Lumpur", "WP"],
  );
});

test("an unclosed bracket in a company name is caught", () => {
  assert.equal(bracketsOpen("Energy Commission (Suruhanjaya Tenaga"), true);
  assert.equal(bracketsOpen("Energy Commission (Suruhanjaya Tenaga)"), false);
});
