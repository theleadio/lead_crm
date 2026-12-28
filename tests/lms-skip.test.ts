// Free LMS courses the sync leaves out (Shawn, 20 Nov 2026). Pure: no database.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  SKIPPED_LMS_COURSES,
  isEmptyPastClass,
  withoutSkippedCourses,
} from "../lib/import/lms-adopt.ts";

const free = SKIPPED_LMS_COURSES[0];
const src = {
  courses: [
    { id: "c1", name: "AI Certification" },
    // Renamed in the LMS: still skipped, the match is on the id.
    { id: free, name: "Vibe Coding Masterclass (Free)" },
  ],
  cohorts: [
    { id: "k1", course_id: "c1" },
    { id: "k2", course_id: free },
  ],
  people: [{ id: "p1" }, { id: "p2" }],
  enrols: [
    { id: "e1", cohort_id: "k1" },
    { id: "e2", cohort_id: "k2" },
  ],
};

test("a skipped course drops its classes and seats, never its people", () => {
  const r = withoutSkippedCourses(src);
  assert.deepEqual(
    r.courses.map((c) => c.id),
    ["c1"],
  );
  assert.deepEqual(
    r.cohorts.map((k) => k.id),
    ["k1"],
  );
  assert.deepEqual(
    r.enrols.map((e) => e.id),
    ["e1"],
  );
  assert.deepEqual(r.people, src.people);
});

test("an empty skip list keeps everything", () => {
  assert.deepEqual(withoutSkippedCourses(src, []), src);
});

test("only a new LMS class that ended with no students is left out", () => {
  assert.equal(isEmptyPastClass(false, true, 0), true);
  assert.equal(isEmptyPastClass(false, false, 0), false); // still to come
  assert.equal(isEmptyPastClass(false, true, 1), false); // it ran
  assert.equal(isEmptyPastClass(true, true, 0), false); // CRM already has it
});
