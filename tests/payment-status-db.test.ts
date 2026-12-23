// The Payment column on the enrolments list and the class roster (22 Dec
// 2026): a real payment, a covered seat, the sign-up sheet label, or unpaid.
import { after } from "node:test";
import assert from "node:assert/strict";
import { listEnrolments } from "../lib/enrolments/list.ts";
import { listRoster } from "../lib/classes/roster.ts";
import { closeDb, db } from "../lib/sql.ts";
import { enrolmentListQuerySchema } from "../lib/validation/enrolment-query.ts";
import { enrol, it, newClass, newPerson, newUser } from "./seed.ts";

after(closeDb);

it("shows paid, sheet label and not paid yet, on the list and the roster", async () => {
  const viewer = await newUser();
  const classId = await newClass({ capacity: 10 });
  const paid = await enrol(classId, "confirmed", {
    personId: await newPerson("Paid Person", "+60120000001"),
  });
  await db()`
    INSERT INTO payment (enrolment_id, method, status, amount_myr, paid_at, notes)
    VALUES (${paid}, 'stripe_card', 'succeeded', 100, now(), 'test')`;
  const sheet = await enrol(classId, "confirmed", {
    personId: await newPerson("Sheet Person", "+60120000002"),
  });
  await db()`UPDATE enrolment SET sheet_payment = 'hrdc_approved' WHERE id = ${sheet}`;
  const unpaid = await enrol(classId, "payment_pending", {
    personId: await newPerson("Unpaid Person", "+60120000003"),
  });

  const list = await listEnrolments(
    enrolmentListQuerySchema.parse({ classId }),
    viewer,
  );
  const byId = (rows: { id: string; paymentStatus: string | null }[]) =>
    Object.fromEntries(rows.map((r) => [r.id, r.paymentStatus]));
  assert.deepEqual(byId(list.data), {
    [paid]: "paid",
    [sheet]: "sheet_hrdc_approved",
    [unpaid]: "unpaid",
  });
  assert.deepEqual(byId(await listRoster(classId, viewer)), byId(list.data));
});

it("a companion seat reads covered when the buyer's seat is paid", async () => {
  const viewer = await newUser();
  const classId = await newClass({ capacity: 10 });
  const buyerPerson = await newPerson("Buyer Person", "+60120000011");
  const buyer = await enrol(classId, "confirmed", { personId: buyerPerson });
  await db()`
    INSERT INTO payment (enrolment_id, method, status, amount_myr, paid_at, notes)
    VALUES (${buyer}, 'stripe_card', 'succeeded', 380, now(), 'test')`;
  const guest = await enrol(classId, "confirmed", {
    personId: await newPerson("Guest Person", "+60120000012"),
  });
  await db()`UPDATE enrolment SET booker_person_id = ${buyerPerson} WHERE id = ${guest}`;
  const rows = await listRoster(classId, viewer);
  assert.equal(rows.find((r) => r.id === guest)?.paymentStatus, "covered");
});

it("sales viewers get no payment status", async () => {
  const sales = await newUser("sales");
  const classId = await newClass({ capacity: 10 });
  await enrol(classId, "confirmed", {
    personId: await newPerson("Anyone", "+60120000021"),
  });
  const rows = await listRoster(classId, sales);
  assert.equal(rows[0].paymentStatus, null);
});
