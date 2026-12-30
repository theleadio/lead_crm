import test from "node:test";
import assert from "node:assert/strict";
import { billingLines, bracketsOpen } from "../lib/quotations/address.ts";
import { splitAddress } from "../lib/quotations/paste.ts";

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

test("pasted KL, Putrajaya and Labuan are both city and state", () => {
  for (const [typed, place] of [
    ["50450 Kuala Lumpur, Wilayah Persekutuan", "Kuala Lumpur"],
    ["50450, Wilayah Persekutuan Kuala Lumpur", "Kuala Lumpur"],
    ["50450 WP Kuala Lumpur, Malaysia", "Kuala Lumpur"],
    ["62100 Putrajaya, W.P.", "Putrajaya"],
    ["87000 Labuan", "Labuan"],
  ]) {
    assert.deepEqual(splitAddress(`1 Jalan Contoh, ${typed}`), {
      street: "1 Jalan Contoh",
      postcode: typed.slice(0, 5),
      city: place,
      state: place,
    });
  }
});
