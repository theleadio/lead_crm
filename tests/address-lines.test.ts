// The address on a Bukku quotation, set out as the team writes it by hand.
import { test } from "node:test";
import assert from "node:assert/strict";
import { addressLines } from "../lib/deals/address-lines.ts";

test("a one-line address becomes street, area, postcode with state, country", () => {
  assert.equal(
    addressLines(
      "67, Jalan Satu 6/10, Taman Dua,, 47301 Petaling Jaya, Selangor, Malaysia",
    ),
    "67, Jalan Satu 6/10,\nTaman Dua,\n47301 Petaling Jaya, Selangor\nMalaysia",
  );
  // The postcode with its own comma, and no country.
  assert.equal(
    addressLines("No.6, Jalan Tiga 72, Taman Empat, 81100, Johor Bahru, Johor"),
    "No.6, Jalan Tiga 72,\nTaman Empat,\n81100 Johor Bahru, Johor",
  );
  assert.equal(
    addressLines("1 Jalan Contoh, 50450 Kuala Lumpur, Malaysia"),
    "1 Jalan Contoh,\n50450 Kuala Lumpur\nMalaysia",
  );
});

test("lines staff typed are kept; an address with no clear postcode is left as it is", () => {
  assert.equal(
    addressLines(
      "67, Jalan Satu, Taman Dua\r\n\r\n 47301 Petaling Jaya, Selangor ",
    ),
    "67, Jalan Satu, Taman Dua\n47301 Petaling Jaya, Selangor",
  );
  for (const same of [
    "1 Jalan Satu",
    "Lot 12345, Jalan Satu, Johor Bahru",
    "12345, Jalan Satu, Johor Bahru",
    "47301 Petaling Jaya",
    "",
  ])
    assert.equal(addressLines(same), same);
  const done = addressLines(
    "1, Jalan Satu, Taman Dua, 47301 Petaling Jaya, Selangor, Malaysia",
  );
  assert.equal(addressLines(done), done);
});
