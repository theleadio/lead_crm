// Payment method "not_stated" (migration 045): allowed in the database, needs no reference
// or proof, and is not a method staff can pick by hand.
import { after } from "node:test";
import assert from "node:assert/strict";
import { closeDb, db } from "../lib/sql.ts";
import { MANUAL_PAYMENT_METHODS } from "../lib/validation/payment.ts";
import { enrol, it, newClass, newPerson } from "./seed.ts";

after(closeDb);

it("a not_stated payment is stored without reference or proof; staff cannot pick it", async () => {
  const seat = await enrol(await newClass({ capacity: 5 }), "confirmed", {
    personId: await newPerson("Not Stated", "+60120000051"),
  });
  const [p] = await db()`
    INSERT INTO payment (enrolment_id, method, status, amount_myr, paid_at)
    VALUES (${seat}, 'not_stated', 'succeeded', 100, now()) RETURNING method`;
  assert.equal(p.method, "not_stated");
  await assert.rejects(
    () => db()`
      INSERT INTO payment (enrolment_id, method, status, amount_myr, paid_at)
      VALUES (${seat}, 'cash', 'succeeded', 100, now())`,
  );
  assert.ok(
    !(MANUAL_PAYMENT_METHODS as readonly string[]).includes("not_stated"),
  );
});
