// Spec §9.12 / §7 / §6: who the three payment routes answer, and what each
// one demands of a request. No database and no session — a route here is
// `getCurrentUser` plus the §6 gate, the body schema and the response mapper,
// and those are what this file checks. The same split as
// `tests/enrolments.test.ts`; the audited 403 itself is checked against the
// database in `payments-permissions`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readIfMatch } from "../lib/api/errors.ts";
import { ROLES, type Role } from "../lib/auth/permissions.ts";
import { canRecordPayment } from "../lib/payments/service.ts";
import { permissionFor } from "../lib/auth/permissions.ts";
import { proofKeyFor } from "../lib/uploads/signer.ts";
import { readFileSync } from "node:fs";
import type { PaymentMatchResult } from "../lib/payments/match.ts";
import { paymentMatchResponse } from "../lib/payments/write-response.ts";
import {
  paymentManualSchema,
  paymentMatchSchema,
  uploadSignSchema,
} from "../lib/validation/payment.ts";

const ENROLMENT = "00000000-0000-4000-8000-000000000001";

// §6 payment row: F R - R - E - E. Operations and finance record, super_admin does
// everything, management and sales read money but never add it, support,
// marketing and part_time have no payment access at all.
test("only super_admin, operations and finance record a payment (§6)", () => {
  const writers: Role[] = ["super_admin", "operations", "finance"];
  for (const role of ROLES)
    assert.equal(
      canRecordPayment({ id: "u", role }),
      writers.includes(role),
      role,
    );
});

test("five roles read a payment, three have none (§6)", () => {
  const readers: Role[] = [
    "super_admin",
    "management",
    "sales",
    "operations",
    "finance",
  ];
  for (const role of ROLES)
    assert.equal(
      permissionFor({ id: "u", role }, "payment", "read").allowed,
      readers.includes(role),
      role,
    );
});

// §6 footnote 3: Operations records a manual payment but cannot refund, and
// nothing in this change deletes a payment (§12.7).
test("nobody deletes a payment through these routes (§12.7)", () => {
  for (const role of ROLES)
    assert.equal(
      permissionFor({ id: "u", role }, "payment", "delete").allowed,
      role === "super_admin",
      role,
    );
});

// POST /api/uploads/sign — the client sends the enrolment and nothing else,
// because the key is minted on the server (design 2).
test("the sign route takes an enrolment id and nothing else", () => {
  assert.equal(
    uploadSignSchema.safeParse({ enrolmentId: ENROLMENT }).success,
    true,
  );
  for (const body of [
    null,
    {},
    { enrolmentId: "not-an-id" },
    { enrolmentId: 1 },
  ])
    assert.equal(uploadSignSchema.safeParse(body).success, false, String(body));
});

test("the key the sign route hands back is prefixed with that enrolment", () => {
  assert.ok(proofKeyFor(ENROLMENT).startsWith(`${ENROLMENT}/`));
});

// POST /api/payments/manual reads If-Match before it looks at the body, so a
// save with no version is 428 and never reaches the store or the database.
test("the manual route's If-Match header is a positive whole number", () => {
  const withHeader = (value: string | null) =>
    readIfMatch(
      new Request("http://test/api/payments/manual", {
        method: "POST",
        headers: value === null ? {} : { "If-Match": value },
      }),
    );
  assert.equal(withHeader("3"), 3);
  assert.equal(withHeader(" 7 "), 7);
  for (const bad of [null, "", "0", "-1", "1.5", "1e3", "abc", '"3"'])
    assert.equal(withHeader(bad), null, `If-Match: ${bad}`);
});

test("the manual route refuses a body that is not a §9.12 payment", () => {
  for (const body of [null, {}, { enrolmentId: ENROLMENT }])
    assert.equal(paymentManualSchema.safeParse(body).success, false);
});

// POST /api/payments/:id/match — §11.3, §7.1. The body is the person and the
// class, and nothing else: the amount and method are the payment row's own.
const PERSON = "00000000-0000-4000-8000-000000000002";
const CLASS = "00000000-0000-4000-8000-000000000003";

test("the match route takes a person and a class and nothing else", () => {
  assert.equal(
    paymentMatchSchema.safeParse({ personId: PERSON, classId: CLASS }).success,
    true,
  );
  for (const body of [
    null,
    {},
    { personId: PERSON },
    { personId: "not-an-id", classId: CLASS },
    { personId: PERSON, classId: CLASS, amountMyr: "1" },
  ])
    assert.equal(
      paymentMatchSchema.safeParse(body).success,
      false,
      JSON.stringify(body),
    );
});

// Read, not imported: the route uses the "@/" alias, which only the bundler
// resolves (as tests/public-register-db.test.ts reads its route).
test("the match route answers 401 signed out, then checks the role, then the body", () => {
  const src = readFileSync(
    new URL("../app/api/payments/[id]/match/route.ts", import.meta.url),
    "utf8",
  );
  const at = (s: string) => src.indexOf(s);
  assert.ok(at('apiError(401, "unauthenticated"') > 0);
  assert.ok(at("canRecordPayment(viewer)") > at("apiError(401"));
  assert.ok(
    at("paymentMatchSchema.safeParse") > at("canRecordPayment(viewer)"),
  );
  assert.ok(at("validationError(parsed.error)") > 0);
});

test("each match result has its status code and error code", async () => {
  const viewer = { id: "u", role: "operations" as const };
  const request = new Request("http://test/api/payments/x/match", {
    method: "POST",
  });
  const cases: [PaymentMatchResult, number, string | null][] = [
    [
      {
        kind: "ok",
        match: {
          paymentId: "p",
          enrolmentId: "e",
          classCode: "C1",
          seatCreated: true,
          status: "confirmed",
        },
      },
      200,
      null,
    ],
    [{ kind: "not_found" }, 404, "not_found"],
    [{ kind: "already_matched" }, 409, "already_matched"],
    [{ kind: "no_seats", classCode: "C1" }, 409, "no_seats"],
    [{ kind: "not_unmatched" }, 422, "not_unmatched"],
    [{ kind: "refunded" }, 422, "refunded"],
    [{ kind: "class_cancelled", classCode: "C1" }, 422, "class_cancelled"],
    [{ kind: "blocked_status", status: "waitlisted" }, 422, "blocked_status"],
  ];
  for (const [result, status, code] of cases) {
    const res = await paymentMatchResponse(result, viewer, request);
    assert.equal(res.status, status, result.kind);
    const json = (await res.json()) as {
      error?: { code: string; message: string };
    };
    assert.equal(json.error?.code ?? null, code, result.kind);
    if (json.error) assert.doesNotMatch(json.error.message, /_/, "plain words");
  }
});
