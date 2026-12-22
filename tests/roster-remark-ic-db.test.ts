// Remark and IC number (22 Dec 2026): who may write a remark, what the roster
// shows, and that the IC number survives a merge, stays out of the audit log
// and goes on erase.
import { after } from "node:test";
import assert from "node:assert/strict";
import { listRoster } from "../lib/classes/roster.ts";
import {
  getEnrolment,
  setRemark,
  updateEnrolmentDetails,
} from "../lib/enrolments/service.ts";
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

it("Edit saves every field together, or none of them", async () => {
  const admin = await newUser("super_admin");
  const id = await enrol(await newClass(), "confirmed", { pricePaid: "3200" });
  const booker = await newPerson("HR Officer");
  const before = (await getEnrolment(id, admin))!;
  const body = {
    ic: { icNumber: IC, personVersion: before.personVersion },
    bookerPersonId: booker,
    price: { pricePaidMyr: "2800", reason: "Early bird" },
    remark: "Vegetarian",
  };

  // The IC number is saved last, so a stale person undoes the other three.
  const refused = await updateEnrolmentDetails(
    id,
    { ...body, ic: { ...body.ic, personVersion: before.personVersion + 1 } },
    before.version,
    admin,
  );
  assert.equal(refused.kind, "stale");
  assert.deepEqual(
    { ...(await getEnrolment(id, admin)), payments: null },
    { ...before, payments: null },
  );

  assert.equal(
    (await updateEnrolmentDetails(id, body, before.version, admin)).kind,
    "ok",
  );
  const after = (await getEnrolment(id, admin))!;
  assert.deepEqual(
    [after.icNumber, after.bookerName, after.pricePaidMyr, after.remark],
    [IC, "HR Officer", "2800.00", "Vegetarian"],
  );
});

it("Edit keeps each role to its own fields", async () => {
  const id = await enrol(await newClass(), "confirmed", { pricePaid: "3200" });
  const booker = await newPerson("Booker");
  const attempt = async (
    role: "sales" | "operations" | "support" | "management",
    part: "ic" | "bookerPersonId" | "price" | "remark",
  ) => {
    const viewer = await newUser(role);
    const now = (await getEnrolment(id, viewer))!;
    const all = {
      ic: { icNumber: IC, personVersion: now.personVersion },
      bookerPersonId: booker,
      price: { pricePaidMyr: "100", reason: "x" },
      remark: "x",
    };
    return (
      await updateEnrolmentDetails(
        id,
        { [part]: all[part] },
        now.version,
        viewer,
      )
    ).kind;
  };
  const parts = ["ic", "bookerPersonId", "price", "remark"] as const;
  const allowed = {
    sales: ["ic", "price"],
    operations: ["bookerPersonId", "price", "remark"],
    support: ["ic"],
    management: [],
  } as Record<string, string[]>;
  for (const role of ["sales", "operations", "support", "management"] as const)
    for (const part of parts)
      assert.equal(
        await attempt(role, part),
        allowed[role].includes(part) ? "ok" : "forbidden",
        `${role} ${part}`,
      );
});

it("Booked by refuses the student, a deleted person and a held ticket seat", async () => {
  const ops = await newUser("operations");
  const classId = await newClass();
  const student = await newPerson("Student");
  const gone = await newPerson("Gone");
  await db()`UPDATE person SET deleted_at = now() WHERE id = ${gone}`;
  const set = async (id: string, bookerPersonId: string | null) =>
    (
      await updateEnrolmentDetails(
        id,
        { bookerPersonId },
        (await getEnrolment(id, ops))!.version,
        ops,
      )
    ).kind;

  const id = await enrol(classId, "confirmed", { personId: student });
  assert.equal(await set(id, student), "bad_booker");
  assert.equal(await set(id, gone), "bad_booker");

  // The buyer's payment finds the second seat by its booker.
  const held = await enrol(classId, "reserved", { bookerName: "Buyer" });
  assert.equal(await set(held, null), "booker_locked");
  // Once confirmed it can change.
  const confirmed = await enrol(classId, "confirmed", { bookerName: "HR" });
  assert.equal(await set(confirmed, null), "ok");
});
