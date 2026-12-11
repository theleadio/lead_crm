// The sign-up sheet dry run, without a database: tab -> class, key check, and
// the per-class comparison. Rows are the shapes the sheet really holds,
// including a companion row with no contact ("x2").
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checkSignupKey,
  classForTab,
  compareTab,
  signupBodySchema,
  signupKeys,
  type SheetRow,
} from "../lib/sync/signups.ts";
import type { ClassFact } from "../lib/sync/participants.ts";

const classes: ClassFact[] = [
  {
    id: "c-fs",
    start_date: "2026-12-14",
    course_name: "AI Full-Stack Building Certification",
    code: "fs-2026-12-14",
  },
  {
    id: "c-ag",
    start_date: "2026-12-14",
    course_name: "AI Agents Online Workshop",
    code: "ai-agents-2026-12-14-zh",
  },
  {
    id: "c-yb",
    start_date: "2026-12-18",
    course_name: "Youth Vibe Coding Bootcamp",
    code: "yb-2026-12-18",
  },
];

test("a tab name finds its class by date and course words", () => {
  assert.equal(
    classForTab("Youth Bootcamp: 18 Dec", classes, "2026-12-11").classId,
    "c-yb",
  );
  assert.equal(
    classForTab("Full Stack 14-15 Dec (Pen)", classes, "2026-12-11").classId,
    "c-fs",
  );
  assert.equal(
    classForTab("AI Agents CN: 14 Dec (Pen)", classes, "2026-12-11").classId,
    "c-ag",
  );
  assert.equal(classForTab("Key", classes, "2026-12-11").reason, "no_date");
  assert.equal(
    classForTab("Claude: 29 Dec", classes, "2026-12-11").reason,
    "no_class",
  );
});

const row = (over: Partial<SheetRow>): SheetRow => ({
  name: "A",
  company: "",
  email: "a@example.com",
  phone: "",
  hrdc: false,
  paid: false,
  color: "green",
  ...over,
});

test("compare counts the sheet's rows against the CRM's seats", () => {
  const people: Record<string, string> = {
    "a@example.com": "p-a",
    "b@example.com": "p-b",
    "c@example.com": "p-c",
    "d@example.com": "p-d",
  };
  const r = compareTab({
    tabName: "Full Stack 14-15 Dec (Pen)",
    classId: "c-fs",
    problem: null,
    rows: [
      row({ email: "a@example.com" }), // green, CRM confirmed
      row({ email: "b@example.com" }), // green, CRM only reserved
      row({ email: "c@example.com" }), // green, no seat
      row({ email: "", phone: "", color: "green" }), // "x2": no contact
      row({ email: "d@example.com", color: "orange" }), // waiting, no seat
      row({ email: "z@example.com" }), // not in the CRM
      row({ email: "a@example.com" }), // same person twice counts once
    ],
    personOf: (x) => people[x.email] ?? null,
    seats: [
      { personId: "p-a", status: "confirmed" },
      { personId: "p-b", status: "reserved" },
      { personId: "p-x", status: "confirmed" }, // paid, not in the sheet
    ],
  });
  assert.equal(r.sheetRows, 7);
  assert.equal(r.sheetConfirm, 6, "the sheet's own count is every green row");
  assert.equal(r.rowsWithoutContact, 1);
  assert.equal(r.rowsWithoutContactGreen, 1);
  assert.equal(r.peopleNotInCrm, 1);
  assert.equal(r.greenWithSeat, 2);
  assert.equal(r.greenSeatNotYetConfirmed, 1);
  assert.equal(r.greenWithoutSeat, 1);
  assert.equal(r.orangeWithoutSeat, 1);
  assert.equal(r.crmSeatsNotInSheet, 1);
  assert.equal(r.crmConfirmed, 2);
  // Counts only: no report field is a person's name, email or phone.
  assert.doesNotMatch(JSON.stringify(r), /example\.com/);
});

test("grey rows that still hold a CRM seat are flagged", () => {
  const r = compareTab({
    tabName: "t",
    classId: "c",
    problem: null,
    rows: [row({ color: "grey" })],
    personOf: () => "p-a",
    seats: [{ personId: "p-a", status: "confirmed" }],
  });
  assert.equal(r.greyStillHoldingSeat, 1);
});

test("the key is its own secret, and only a dry run is accepted", () => {
  const env = {
    SIGNUP_SYNC_KEY: "k".repeat(20),
    PUBLIC_API_KEY: "p".repeat(20),
  };
  assert.deepEqual(signupKeys(env), ["k".repeat(20)]);
  assert.equal(checkSignupKey(env, "k".repeat(20)), "ok");
  assert.equal(checkSignupKey(env, "x"), "bad");
  assert.equal(checkSignupKey({}, "x"), "unconfigured");
  assert.equal(
    checkSignupKey(
      { SIGNUP_SYNC_KEY: "p".repeat(20), PUBLIC_API_KEY: "p".repeat(20) },
      "p".repeat(20),
    ),
    "unconfigured",
    "a public key is never a sync key",
  );
  const ok = signupBodySchema.safeParse({
    dryRun: true,
    tab: { gid: 1, name: "t", rows: [{ color: "green" }] },
  });
  assert.equal(ok.success, true);
  assert.equal(
    signupBodySchema.safeParse({ tab: { gid: 1, name: "t", rows: [] } })
      .success,
    false,
  );
});
