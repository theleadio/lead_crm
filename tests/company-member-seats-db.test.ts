// A company page lists the seats of its current members, even when the seat has no deal
// (imported seats have none), and its total revenue counts their payments (24 Dec 2026).
import { after } from "node:test";
import assert from "node:assert/strict";
import { getCompanyDetail } from "../lib/companies/service.ts";
import { closeDb, db } from "../lib/sql.ts";
import { enrol, it, newClass, newPerson, newUser } from "./seed.ts";

after(closeDb);

it("lists a member's seat without a deal and counts its payment", async () => {
  const viewer = await newUser("super_admin");
  const [co] = await db()`
    INSERT INTO company (legal_name) VALUES ('Member Seats Test Sdn Bhd') RETURNING id`;
  const person = await newPerson("Member Person", "+60120000051");
  const other = await newPerson("Other Person", "+60120000052");
  await db()`INSERT INTO company_membership (person_id, company_id) VALUES (${person}, ${co.id})`;
  const classId = await newClass({ capacity: 10, startOffsetDays: -10 });
  const seat = await enrol(classId, "confirmed", { personId: person });
  await enrol(classId, "confirmed", { personId: other });
  await db()`
    INSERT INTO payment (enrolment_id, method, status, amount_myr, paid_at, notes)
    VALUES (${seat}, 'stripe_card', 'succeeded', 500, now(), 'test')`;
  const r = await getCompanyDetail(co.id as string, viewer);
  assert.equal(r.kind, "ok");
  if (r.kind !== "ok") return;
  assert.equal(r.detail.enrolments?.length, 1);
  assert.equal(r.detail.enrolments?.[0].id, seat);
  assert.equal(Number(r.detail.totalRevenueMyr), 500);
});
