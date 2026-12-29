// Absent students (lib/import/lms-adopt.ts): who the LMS check-ins say came,
// and what that does to a seat.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { attendanceOf, markAttendance } from "../lib/import/lms-adopt.ts";
import { closeDb, db } from "../lib/sql.ts";
import { enrol, it, newClass } from "./seed.ts";

after(closeDb);

const row = (id: string, cohort: string, who: string, at?: string) => ({
  id,
  cohort_id: cohort,
  participant_id: who,
  checked_in_at: at ?? null,
});

test("absent only in a class someone checked into, by person or by name", () => {
  const names = new Map([
    ["a", "Tan Mei"],
    ["a2", " tan  MEI "],
    ["b", "Lee"],
    ["c", "Ong"],
  ]);
  const out = attendanceOf(
    [
      row("1", "k1", "a"),
      row("2", "k1", "a2", "2027-01-09"),
      row("3", "k1", "b"),
      row("4", "k2", "c"),
    ],
    names,
  );
  assert.deepEqual(out, { present: ["1", "2"], absent: ["3"] });
});

async function seat(status: string, endDate: string) {
  const classId = await newClass({ capacity: 10 });
  await db()`
    UPDATE class SET start_date = ${endDate}, end_date = ${endDate}
    WHERE id = ${classId}`;
  const id = await enrol(classId, "confirmed");
  const lms = crypto.randomUUID();
  await db()`UPDATE enrolment SET lms_enrollment_id = ${lms} WHERE id = ${id}`;
  if (status === "completed")
    await db()`UPDATE enrolment SET status = 'completed', completed_at = now() WHERE id = ${id}`;
  return { id, lms };
}

const statusOf = async (id: string) =>
  (await db()`SELECT status FROM enrolment WHERE id = ${id}`)[0].status;

it("marks a no-show once, and a later check-in undoes it", async () => {
  const s = await seat("completed", "2026-02-10");
  const mark = () =>
    markAttendance(db(), { present: [], absent: [s.lms] }, "2026-02-01");
  assert.deepEqual((await mark()).absent, [s.id]);
  assert.equal(await statusOf(s.id), "no_show");
  assert.deepEqual((await mark()).absent, []);

  const late = await markAttendance(
    db(),
    { present: [s.lms], absent: [] },
    "2026-02-01",
  );
  assert.deepEqual(late.present, [s.id]);
  assert.equal(await statusOf(s.id), "completed");
});

it("leaves older classes and classes still to run alone", async () => {
  const old = await seat("completed", "2026-01-10");
  const ahead = await seat("confirmed", "2099-03-01");
  const out = await markAttendance(
    db(),
    { present: [], absent: [old.lms, ahead.lms] },
    "2026-02-01",
  );
  assert.deepEqual(out.absent, []);
  assert.equal(await statusOf(old.id), "completed");
  assert.equal(await statusOf(ahead.id), "confirmed");
});
