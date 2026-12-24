import assert from "node:assert/strict";
import { test } from "node:test";
import { signedUpText } from "../lib/enrolments/signed-up-text.ts";

test("import date is labelled, real dates are shown", () => {
  const imported = signedUpText({
    signedUpAt: "2026-12-24T03:00:00.000Z",
    createdAt: "2026-12-24T03:00:00.000Z",
    classEndDate: "2026-08-07",
  });
  assert.match(imported, /^Imported /);
  const real = signedUpText({
    signedUpAt: "2026-07-01T03:00:00.000Z",
    createdAt: "2026-12-24T03:00:00.000Z",
    classEndDate: "2026-08-07",
  });
  assert.doesNotMatch(real, /Imported/);
  const normal = signedUpText({
    signedUpAt: "2026-12-20T03:00:00.000Z",
    createdAt: "2026-12-20T03:00:00.000Z",
    classEndDate: "2027-01-16",
  });
  assert.doesNotMatch(normal, /Imported/);
});
