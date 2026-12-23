// The HRDC fee on a course, and the deal Value it fills in (23 Dec 2026).
// Each test rolls back. Skipped when DATABASE_URL isn't set.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import type { Viewer } from "../lib/auth/permissions.ts";
import { getCourse, updateCourse } from "../lib/courses/service.ts";
import { createDeal, updateDeal } from "../lib/deals/detail-service.ts";
import type { DealDetail, DealUpdate } from "../lib/deals/types.ts";
import { captureLead } from "../lib/public/leads.ts";
import { closeDb, db, rollbackAfter } from "../lib/sql.ts";
import { leadSchema } from "../lib/validation/public.ts";
import { SEED_USERS } from "../scripts/seed-ids.ts";

after(closeDb);

const it = (name: string, fn: () => Promise<void>) =>
  test(name, { skip: !process.env.DATABASE_URL && "no DATABASE_URL" }, () =>
    rollbackAfter(fn),
  );

const admin: Viewer = { id: SEED_USERS.admin, role: "super_admin" };

async function course(fee: string | null) {
  const code = `T-${crypto.randomUUID()}`;
  const [c] = await db()`
    INSERT INTO course (code, name_en, track, duration_days, list_price_myr, hrdc_fee_myr)
    VALUES (${code}, 'Test course', 'workshop', 1, 3480, ${fee}) RETURNING id`;
  return { id: c.id as string, code };
}

async function open(body: object): Promise<DealDetail> {
  const [p] = await db()`
    INSERT INTO person (full_name, email)
    VALUES ('Tan Mei Ling', ${`${crypto.randomUUID()}@lead.test`}) RETURNING id`;
  const r = await createDeal(
    { pipeline: "corporate", personId: p.id, ...body },
    admin,
  );
  assert.ok(r.kind === "created");
  return r.deal;
}

async function edit(d: DealDetail, body: DealUpdate): Promise<DealDetail> {
  const r = await updateDeal(d.id, body, d.version, admin);
  assert.ok(r.kind === "ok");
  return r.deal;
}

it("Value follows the HRDC fee and the headcount until someone types one", async () => {
  const a = await course("3780");
  const b = await course("980");
  let d = await open({ courseId: a.id, headcount: 1 });
  assert.equal(d.amountMyr, "3780.00");
  d = await edit(d, { headcount: 2 });
  assert.equal(d.amountMyr, "7560.00");
  d = await edit(d, { courseId: b.id });
  assert.equal(d.amountMyr, "1960.00");

  // A group discount, typed by staff, stays.
  d = await edit(d, { amountMyr: "1800" });
  d = await edit(d, { headcount: 3 });
  assert.equal(d.amountMyr, "1800.00");
});

it("an edit elsewhere leaves a blank Value blank; a course without a fee gives none", async () => {
  const a = await course("3780");
  let d = await open({ courseId: a.id, headcount: 1 });
  d = await edit(d, { amountMyr: null });
  d = await edit(d, { hrdcGrantRef: "G-1" });
  assert.equal(d.amountMyr, null);
  const none = await open({ courseId: (await course(null)).id, headcount: 2 });
  assert.equal(none.amountMyr, null);
});

it("moving a deal to HRDC fills Value; moving it off takes its own figure away", async () => {
  const a = await course("3780");
  let d = await open({ pipeline: "individual", courseId: a.id, headcount: 1 });
  assert.equal(d.amountMyr, null);
  d = await edit(d, { fundingType: "hrdc" });
  assert.equal(d.pipeline, "corporate");
  assert.equal(d.amountMyr, "3780.00");
  d = await edit(d, { fundingType: "self" });
  assert.equal(d.amountMyr, null);
});

it("moving to HRDC with no headcount counts one person; a closed deal keeps its Value", async () => {
  const a = await course("3780");
  let d = await open({ pipeline: "individual", courseId: a.id });
  d = await edit(d, { fundingType: "hrdc" });
  assert.equal(d.headcount, 1);
  assert.equal(d.amountMyr, "3780.00");
  await db()`UPDATE deal SET stage = 'lost', lost_at = now(),
    lost_reason_id = (SELECT id FROM lost_reason LIMIT 1) WHERE id = ${d.id}`;
  const [{ version }] =
    await db()`SELECT version::int FROM deal WHERE id = ${d.id}`;
  d = await edit({ ...d, version }, { headcount: 2 });
  assert.equal(d.amountMyr, "3780.00");
});

it("a new fee on the course reaches open deals still at the old one, not typed or quoted ones", async () => {
  const a = await course("3780");
  const plain = await open({ courseId: a.id, headcount: 2 });
  const typed = await open({ courseId: a.id, headcount: 2, amountMyr: "7000" });
  const quoted = await open({ courseId: a.id, headcount: 2 });
  await db()`UPDATE deal SET hrdc_quote_id = 1 WHERE id = ${quoted.id}`;
  const c = await getCourse(a.id);
  const r = await updateCourse(a.id, { hrdcFeeMyr: "4000" }, c!.version, admin);
  assert.equal(r.kind, "ok");
  const value = async (id: string) =>
    (await db()`SELECT amount_myr FROM deal WHERE id = ${id}`)[0].amount_myr;
  assert.equal(await value(plain.id), "8000.00");
  assert.equal(await value(typed.id), "7000.00");
  assert.equal(await value(quoted.id), "7560.00");
});

it("a website HRDC request opens with its Value", async () => {
  const a = await course("3780");
  const r = await captureLead(
    leadSchema.parse({
      fullName: "Tan Mei Ling",
      email: `${crypto.randomUUID()}@lead.test`,
      phone: `+6011${Math.floor(1e7 + Math.random() * 8e7)}`,
      hrdcIntended: true,
      headcount: 2,
      courseInterest: a.code,
      idempotencyKey: crypto.randomUUID(),
    }),
    { landingUrl: null, referrer: null },
  );
  const [d] = await db()`
    SELECT amount_myr FROM deal WHERE id = ${r.dealId}`;
  assert.equal(d.amount_myr, "7560.00");
});

it("the course page saves and clears the HRDC fee", async () => {
  const a = await course(null);
  const save = async (hrdcFeeMyr: string | null) => {
    const c = await getCourse(a.id);
    const r = await updateCourse(a.id, { hrdcFeeMyr }, c!.version, admin);
    assert.equal(r.kind, "ok");
    return (await getCourse(a.id))!.hrdcFeeMyr;
  };
  assert.equal(await save("3780"), "3780.00");
  assert.equal(await save(null), null);
});
