// The LMS sync moves a seat it already had to completed once its class has
// ended (scripts/sync-lms.ts), and touches no other status.
import { after } from "node:test";
import assert from "node:assert/strict";
import { completeSeats } from "../lib/import/lms-adopt.ts";
import { closeDb, db } from "../lib/sql.ts";
import { enrol, it, newClass } from "./seed.ts";

after(closeDb);

const endClass = (id: string) => db()`
  UPDATE class SET start_date = '2026-01-10', end_date = '2026-01-11' WHERE id = ${id}`;

it("completes a confirmed seat of an ended class once, with one audit row", async () => {
  const classId = await newClass();
  const seat = await enrol(classId, "confirmed");
  await endClass(classId);

  assert.deepEqual(await completeSeats(db(), [seat]), [seat]);
  assert.deepEqual(await completeSeats(db(), [seat]), []);

  const [row] = await db()`
    SELECT status, (completed_at AT TIME ZONE 'UTC')::date::text AS day
    FROM enrolment WHERE id = ${seat}`;
  assert.equal(row.status, "completed");
  assert.equal(row.day, "2026-01-11");
  const audits = await db()`
    SELECT before, after FROM audit_log WHERE entity_id = ${seat}`;
  assert.equal(audits.length, 1);
  assert.equal(audits[0].before.status, "confirmed");
  assert.equal(audits[0].after.by, "sync-lms");
});

it("leaves other statuses, and classes still to run, alone", async () => {
  const classId = await newClass({ capacity: 10 });
  const seats = await Promise.all(
    ["cancelled", "attended", "no_show", "payment_pending"].map((s) =>
      enrol(classId, s),
    ),
  );
  await endClass(classId);
  const upcoming = await enrol(await newClass(), "confirmed");

  assert.deepEqual(await completeSeats(db(), [...seats, upcoming]), []);
  assert.deepEqual(await completeSeats(db(), []), []);
});
