// Payment per the sign-up sheet (22 Dec 2026): set and clear with an audit
// row, no payment row is created, and a companion shows the buyer's payment.
import { after } from "node:test";
import assert from "node:assert/strict";
import { getEnrolment, setSheetPayment } from "../lib/enrolments/service.ts";
import { closeDb, db } from "../lib/sql.ts";
import { enrol, newClass, newPerson, newUser, pay, it } from "./seed.ts";

after(closeDb);

const versionOf = async (id: string) =>
  Number(
    (await db()`SELECT version FROM enrolment WHERE id = ${id}`)[0].version,
  );

it("sets and clears the sheet payment, audits it, and creates no payment", async () => {
  const ops = await newUser("operations");
  const id = await enrol(await newClass(), "confirmed", { pricePaid: "780" });

  const r = await setSheetPayment(id, "card", await versionOf(id), ops);
  assert.equal(r.kind, "ok");
  assert.equal((await getEnrolment(id, ops))?.sheetPayment, "card");
  const [{ n }] = await db()`
    SELECT count(*)::int AS n FROM payment WHERE enrolment_id = ${id}`;
  assert.equal(n, 0);
  const [audit] = await db()`
    SELECT before, after FROM audit_log
    WHERE entity = 'enrolment' AND entity_id = ${id} AND user_id = ${ops.id}`;
  assert.equal(audit.before.sheetPayment, null);
  assert.equal(audit.after.sheetPayment, "card");

  const c = await setSheetPayment(id, null, await versionOf(id), ops);
  assert.equal(c.kind, "ok");
  assert.equal((await getEnrolment(id, ops))?.sheetPayment, null);
});

it("refuses a stale version and a viewer who cannot write", async () => {
  const ops = await newUser("operations");
  const id = await enrol(await newClass(), "confirmed");
  const stale = await setSheetPayment(id, "paid", 999, ops);
  assert.equal(stale.kind, "stale");
  const viewer = await newUser("marketing");
  const denied = await setSheetPayment(id, "paid", await versionOf(id), viewer);
  assert.equal(denied.kind, "forbidden");
});

it("a companion is covered by the buyer's succeeded payment", async () => {
  const ops = await newUser("operations");
  const cls = await newClass();
  const buyerId = await newPerson("Buyer Person");
  const buyerEnrol = await enrol(cls, "confirmed", { personId: buyerId });
  await pay(buyerEnrol, { method: "stripe_card", amount: "1560.00" });
  const [c] = await db()`
    INSERT INTO enrolment (person_id, class_id, status, booker_person_id)
    VALUES (${await newPerson("Companion Person")}, ${cls}, 'confirmed', ${buyerId})
    RETURNING id`;
  assert.equal(
    (await getEnrolment(c.id as string, ops))?.coveredByName,
    "Buyer Person",
  );
  assert.equal((await getEnrolment(buyerEnrol, ops))?.coveredByName, null);
});
