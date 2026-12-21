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

it("sales changes the price on a confirmed enrolment with no deal", async () => {
  const sales = await newUser("sales");
  const id = await enrol(await newClass(), "confirmed", {
    pricePaid: "734.40",
  });
  const { version } = await priceOf(id);

  const result = await setPricePaid(
    id,
    { pricePaidMyr: "100", reason: "Employee price" },
    Number(version),
    sales,
  );
  assert.equal(result.kind, "ok");
  assert.equal((await priceOf(id)).price, "100.00");
});

it("refuses management and support, and a stale version", async () => {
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
