// Staff remark on a sign-up, HRDC-pending count and roster contact
// (22 Dec 2026).
import { after } from "node:test";
import assert from "node:assert/strict";
import { listRoster } from "../lib/classes/roster.ts";
import { getClass } from "../lib/classes/service.ts";
import { setRemark } from "../lib/enrolments/service.ts";
import { closeDb, db } from "../lib/sql.ts";
import { enrol, newClass, newUser, it } from "./seed.ts";

after(closeDb);

const versionOf = async (id: string) =>
  Number(
    (await db()`SELECT version FROM enrolment WHERE id = ${id}`)[0].version,
  );

it("sets, edits and clears the remark with an audit row; refuses stale and non-writers", async () => {
  const ops = await newUser("operations");
  const cls = await newClass();
  const id = await enrol(cls, "payment_pending");

  assert.equal(
    (await setRemark(id, "  call on Mon  ", await versionOf(id), ops)).kind,
    "ok",
  );
  const [row] = await listRoster(cls, ops);
  assert.equal(row.remark, "call on Mon");
  const [audit] = await db()`
    SELECT before, after FROM audit_log
    WHERE entity = 'enrolment' AND entity_id = ${id} AND user_id = ${ops.id}`;
  assert.equal(audit.before.remark, null);
  assert.equal(audit.after.remark, "call on Mon");

  assert.equal(
    (await setRemark(id, "   ", await versionOf(id), ops)).kind,
    "ok",
  );
  assert.equal((await listRoster(cls, ops))[0].remark, null);

  assert.equal((await setRemark(id, "x", 999, ops)).kind, "stale");
  const viewer = await newUser("marketing");
  assert.equal(
    (await setRemark(id, "x", await versionOf(id), viewer)).kind,
    "forbidden",
  );
});

it("counts unpaid HRDC seats as HRDC reserved, not pending, and shows contact only on the roster rows", async () => {
  const ops = await newUser("operations");
  const cls = await newClass();
  const hrdc = await enrol(cls, "payment_pending", {
    name: "Hrdc Person",
    phone: "+60123450001",
  });
  await db()`UPDATE enrolment SET funding_type = 'hrdc' WHERE id = ${hrdc}`;
  await enrol(cls, "payment_pending");
  await enrol(cls, "confirmed");

  const c = await getClass(cls, ops);
  assert.equal(c?.hrdcCount, 1);
  assert.equal(c?.pendingCount, 1);
  assert.equal(c?.soldCount, 1);

  const rows = await listRoster(cls, ops);
  const h = rows.find((r) => r.id === hrdc)!;
  assert.equal(h.fundingType, "hrdc");
  assert.equal(h.phone, "+60123450001");
});

it("the Classes list leaves out a flagged duplicate, and only that one", async () => {
  const ops = await newUser("operations");
  const { listClasses } = await import("../lib/classes/service.ts");
  const { classListQuerySchema } =
    await import("../lib/validation/class-query.ts");
  const hidden = await newClass();
  const shown = await newClass();
  await db()`UPDATE class SET hidden_in_list = true WHERE id = ${hidden}`;
  const res = await listClasses(
    classListQuerySchema.parse({ limit: "100" }),
    ops,
  );
  const ids = res.data.map((c: { id: string }) => c.id);
  assert.ok(!ids.includes(hidden));
  assert.ok(ids.includes(shown));
});
