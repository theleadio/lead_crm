import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isGoneSeat,
  sortRoster,
  type RosterRow,
} from "../lib/classes/types.ts";

const row = (id: string, over: Partial<RosterRow>) =>
  ({ id, personName: id, pricePaidMyr: null, ...over }) as RosterRow;
const ids = (rows: RosterRow[], sort?: string) =>
  sortRoster(rows, sort)
    .map((r) => r.id)
    .join("");

test("roster sort: money by amount, blanks last both ways, ties keep order", () => {
  const rows = [
    row("a", { pricePaidMyr: "950.40" }),
    row("b", {}),
    row("c", { pricePaidMyr: "1200.00" }),
    row("d", { pricePaidMyr: "950.40" }),
  ];
  assert.equal(ids(rows), "abcd");
  assert.equal(ids(rows, "price"), "adcb");
  assert.equal(ids(rows, "-price"), "cadb");
});

test("roster sort: names ignore case", () => {
  const rows = ["Bob", "adam", "Ahmad"].map((n) => row(n, {}));
  assert.equal(ids(rows, "name"), "adamAhmadBob");
});

test("roster: cancelled, refunded and transferred seats are the hidden ones", () => {
  for (const status of ["cancelled", "refunded", "transferred"])
    assert.equal(isGoneSeat({ status } as RosterRow), true);
  for (const status of [
    "confirmed",
    "payment_pending",
    "reserved",
    "waitlisted",
    "completed",
  ])
    assert.equal(isGoneSeat({ status } as RosterRow), false);
});
