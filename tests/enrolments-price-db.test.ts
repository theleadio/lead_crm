// Edit price paid (18 Dec 2026): who may, what it writes, and that a refused
// edit writes nothing.
import { after } from "node:test";
import assert from "node:assert/strict";
import { setPricePaid } from "../lib/enrolments/service.ts";
import { closeDb, db } from "../lib/sql.ts";
import { enrol, it, newClass, newUser } from "./seed.ts";

after(closeDb);

const priceOf = async (id: string) => {
  const [r] = await db()`
    SELECT price_paid_myr::text AS price, version FROM enrolment WHERE id = ${id}`;
  return r;
};

// An enrolment on a deal owned by `ownerId`.
async function enrolOnDeal(ownerId: string): Promise<string> {
  const classId = await newClass();
  const id = await enrol(classId, "payment_pending", { pricePaid: "3200" });
  await db()`
    WITH d AS (
      INSERT INTO deal (pipeline, stage, person_id, course_id, owner_user_id)
      SELECT 'individual', 'engaged', e.person_id, c.course_id, ${ownerId}
      FROM enrolment e JOIN class c ON c.id = e.class_id WHERE e.id = ${id}
      RETURNING id)
    UPDATE enrolment SET deal_id = (SELECT id FROM d) WHERE id = ${id}`;
  return id;
}

const body = { pricePaidMyr: "2800.00", reason: "Early-bird discount" };

it("operations changes the price and the audit row keeps old, new and why", async () => {
  const ops = await newUser("operations");
  const id = await enrol(await newClass(), "confirmed", { pricePaid: "3200" });
  const { version } = await priceOf(id);

  const result = await setPricePaid(id, body, Number(version), ops);
  assert.equal(result.kind, "ok");
  assert.equal((await priceOf(id)).price, "2800.00");

  const [audit] = await db()`
    SELECT before, after FROM audit_log
    WHERE entity = 'enrolment' AND entity_id = ${id} AND user_id = ${ops.id}`;
  assert.equal(audit.before.pricePaidMyr, "3200.00");
  assert.equal(audit.after.pricePaidMyr, "2800.00");
  assert.equal(audit.after.reason, "Early-bird discount");
});

it("sales changes the price on an enrolment whose deal they own", async () => {
  const sales = await newUser("sales");
  const id = await enrolOnDeal(sales.id);
  const { version } = await priceOf(id);

  const result = await setPricePaid(id, body, Number(version), sales);
  assert.equal(result.kind, "ok");
  assert.equal((await priceOf(id)).price, "2800.00");
});

it("refuses sales on someone else's deal, and on an enrolment with no deal", async () => {
  const sales = await newUser("sales");
  const other = await newUser("sales");
  const theirs = await enrolOnDeal(other.id);
  const noDeal = await enrol(await newClass(), "reserved", {
    pricePaid: "3200",
  });

  for (const id of [theirs, noDeal]) {
    const { version } = await priceOf(id);
    const result = await setPricePaid(id, body, Number(version), sales);
    assert.equal(result.kind, "forbidden");
    assert.equal((await priceOf(id)).price, "3200.00");
  }
});

it("refuses roles without enrolment write, and a stale version", async () => {
  const id = await enrol(await newClass(), "payment_pending", {
    pricePaid: "3200",
  });
  const { version } = await priceOf(id);

  for (const role of ["management", "support"] as const) {
    const result = await setPricePaid(
      id,
      body,
      Number(version),
      await newUser(role),
    );
    assert.equal(result.kind, "forbidden");
  }
  const stale = await setPricePaid(
    id,
    body,
    Number(version) + 1,
    await newUser(),
  );
  assert.equal(stale.kind, "stale");
  assert.equal((await priceOf(id)).price, "3200.00");
});
