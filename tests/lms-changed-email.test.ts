// A student who signs in to the LMS with another email than they booked with
// keeps their CRM seat (29 Dec 2026). Pure: no database.
import assert from "node:assert/strict";
import { test } from "node:test";
import { bookedPersonBySeat } from "../lib/import/lms-adopt.ts";

const people = [
  { id: "old", email: "booked@x.my" },
  { id: "new", email: "own@x.my" },
  { id: "other", email: "other@x.my" },
];
const crm = new Map([["booked@x.my", "crm1"]]);
const seat = (id: string, participant_id: string, enrolled_email: unknown) => ({
  id,
  participant_id,
  enrolled_email,
  cohort_id: "k1",
});
const booked = (...enrols: ReturnType<typeof seat>[]) => [
  ...bookedPersonBySeat(enrols, people, crm),
];

test("a seat under another email goes to the person who booked", () => {
  assert.deepEqual(booked(seat("s1", "new", " Booked@X.my ")), [
    ["s1", "crm1"],
  ]);
});

test("same email, no booking email or a booker not in the CRM: no change", () => {
  assert.deepEqual(
    booked(
      seat("s1", "old", "booked@x.my"),
      seat("s2", "new", null),
      seat("s3", "other", "unknown@x.my"),
    ),
    [],
  );
});

test("one person booking for others keeps the seats apart", () => {
  // The booker has their own seat, in either order.
  const own = seat("s1", "old", "booked@x.my");
  const guest = seat("s2", "new", "booked@x.my");
  assert.deepEqual(booked(own, guest), []);
  assert.deepEqual(booked(guest, own), []);
  // Or booked two others and has no seat.
  assert.deepEqual(booked(guest, seat("s3", "other", "booked@x.my")), []);
});

test("the booker's seat in another class does not matter", () => {
  const elsewhere = { ...seat("s1", "old", "booked@x.my"), cohort_id: "k2" };
  assert.deepEqual(booked(elsewhere, seat("s2", "new", "booked@x.my")), [
    ["s2", "crm1"],
  ]);
});
