// Remark and IC number (22 Dec 2026): who may write a remark, what the roster
// shows, and that the IC number survives a merge, stays out of the audit log
// and goes on erase.
import { after } from "node:test";
import assert from "node:assert/strict";
import { listRoster } from "../lib/classes/roster.ts";
import { getEnrolment, setRemark } from "../lib/enrolments/service.ts";
import { erasePerson } from "../lib/people/delete-service.ts";
import { getPersonDetail, updatePerson } from "../lib/people/detail-service.ts";
import { mergePeople } from "../lib/people/merge-service.ts";
import { closeDb, db } from "../lib/sql.ts";
import { personUpdateSchema } from "../lib/validation/person.ts";
import { enrol, it, newClass, newPerson, newUser } from "./seed.ts";

after(closeDb);

const IC = "900101-14-5678";
const giveIc = (id: string, ic = IC) =>
  db()`UPDATE person SET ic_number = ${ic} WHERE id = ${id}`;
const icOf = async (id: string) =>
  (await db()`SELECT ic_number FROM person WHERE id = ${id}`)[0].ic_number;

it("operations writes, changes and clears a remark; the roster shows it", async () => {
  const ops = await newUser("operations");
  const classId = await newClass();
  const personId = await newPerson("Remark Test");
  await giveIc(personId);
  const id = await enrol(classId, "confirmed", { personId });

  const [row] = await listRoster(classId, ops);
  assert.equal(row.icNumber, IC);
  assert.equal(row.remark, null);

  const saved = await setRemark(id, "Wants new dates", row.version, ops);
  assert.equal(saved.kind, "ok");
  const [shown] = await listRoster(classId, ops);
  assert.equal(shown.remark, "Wants new dates");

  // The enrolment page shows the same two.
  const detail = await getEnrolment(id, ops);
  assert.equal(detail?.icNumber, IC);
  assert.equal(detail?.remark, "Wants new dates");
  assert.ok(detail?.personVersion);

  // The version read before that save is now old.
  assert.equal((await setRemark(id, "x", row.version, ops)).kind, "stale");
  assert.equal((await setRemark(id, "", shown.version, ops)).kind, "ok");
  assert.equal((await listRoster(classId, ops))[0].remark, null);

  const audit = await db()`
    SELECT before, after FROM audit_log WHERE entity_id = ${id}`;
  assert.equal(audit.length, 2);
  assert.ok(!JSON.stringify(audit).includes("new dates"));
});

it("roles without enrolment write can't change a remark", async () => {
  const id = await enrol(await newClass(), "confirmed");
  for (const role of ["management", "sales", "support", "marketing"] as const)
    assert.equal(
      (await setRemark(id, "x", 1, await newUser(role))).kind,
      "forbidden",
    );
});

it("the IC number saves, is hidden from marketing and from the audit log", async () => {
  const admin = await newUser("super_admin");
  const id = await newPerson("IC Test");
  const saved = await updatePerson(id, { icNumber: IC }, 1, admin);
  assert.ok(saved.kind === "updated" && saved.person.icNumber === IC);

  const seen = await getPersonDetail(id, await newUser("marketing"));
  assert.ok(seen.kind === "ok" && seen.detail.person.icNumber === "••••");

  const audit = await db()`
    SELECT before, after FROM audit_log WHERE entity_id = ${id}`;
  assert.ok(!JSON.stringify(audit).includes(IC));

  assert.ok(personUpdateSchema.safeParse({ icNumber: "A1234567" }).success);
  assert.ok(!personUpdateSchema.safeParse({ icNumber: "<b>1</b>" }).success);
});

it("a merge keeps the only IC number, and never overwrites the kept one", async () => {
  const admin = await newUser("super_admin");
  const [from, to, from2] = [
    await newPerson("Dup A"),
    await newPerson("Dup B"),
    await newPerson("Dup C"),
  ];
  await giveIc(from);
  await giveIc(from2, "A1234567");
  await mergePeople(from, { targetId: to, fields: {} }, admin);
  assert.equal(await icOf(to), IC);
  await mergePeople(from2, { targetId: to, fields: {} }, admin);
  assert.equal(await icOf(to), IC);
});

it("erase clears the IC number and the remarks", async () => {
  const admin = await newUser("super_admin");
  const personId = await newPerson("Erase Me");
  await giveIc(personId);
  const id = await enrol(await newClass(), "confirmed", { personId });
  await db()`UPDATE enrolment SET remark = 'Sick' WHERE id = ${id}`;
  assert.equal((await erasePerson(personId, "PDPA", admin)).kind, "done");
  assert.equal(await icOf(personId), null);
  const [e] = await db()`SELECT remark FROM enrolment WHERE id = ${id}`;
  assert.equal(e.remark, null);
});
