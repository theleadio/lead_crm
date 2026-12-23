// Integration tests for spec §9.5 Deals board and §12.5 stage moves against
// the seeded dev database. Each test rolls back. Skipped when DATABASE_URL
// isn't set.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import type { Viewer } from "../lib/auth/permissions.ts";
import { moveDealStage } from "../lib/deals/stage-service.ts";
import { listDeals, listLostReasons } from "../lib/deals/service.ts";
import type { DealListQuery } from "../lib/deals/types.ts";
import { closeDb, db, rollbackAfter } from "../lib/sql.ts";
import { SEED_USERS } from "../scripts/seed-ids.ts";

after(closeDb);

const it = (name: string, fn: () => Promise<void>) =>
  test(name, { skip: !process.env.DATABASE_URL && "no DATABASE_URL" }, () =>
    rollbackAfter(fn),
  );

const admin: Viewer = { id: SEED_USERS.admin, role: "super_admin" };
const sales: Viewer = { id: SEED_USERS.weiPing, role: "sales" };
const finance: Viewer = { id: SEED_USERS.daphne, role: "finance" };

// A fresh course, so filter[course] isolates the deals a test inserts.
async function newCourse(isActive = true): Promise<string> {
  const [c] = await db()`
    INSERT INTO course (code, name_en, track, duration_days, is_active)
    VALUES (${`T-${crypto.randomUUID()}`}, 'Test course', 'workshop', 1, ${isActive})
    RETURNING id`;
  return c.id;
}

async function anyPerson(): Promise<string> {
  const [p] = await db()`
    SELECT id FROM person WHERE deleted_at IS NULL AND merged_into_id IS NULL LIMIT 1`;
  return p.id;
}

type DealRow = {
  pipeline?: "individual" | "corporate";
  stage?: string;
  amount?: string | null;
  owner?: string | null;
  funding?: string | null;
  daysInStage?: number;
  company?: string | null;
  headcount?: number | null;
  hrdc?: {
    ref: string | null;
    approval: string | null;
    deadline: string | null;
  };
};

// Open stages only; won/lost need their timestamps (schema CHECKs).
async function insertDeal(course: string, row: DealRow = {}): Promise<string> {
  const [d] = await db()`
    INSERT INTO deal (pipeline, stage, person_id, course_id, amount_myr,
                      owner_user_id, funding_type, stage_changed_at, company_id,
                      headcount, hrdc_grant_ref, hrdc_approval_date, hrdc_deadline_date)
    VALUES (${row.pipeline ?? "individual"}, ${row.stage ?? "new"}, ${await anyPerson()},
            ${course}, ${row.amount ?? null}, ${row.owner ?? null}, ${row.funding ?? null},
            now() - make_interval(days => ${row.daysInStage ?? 0}), ${row.company ?? null},
            ${row.headcount ?? null}, ${row.hrdc?.ref ?? null}, ${row.hrdc?.approval ?? null},
            ${row.hrdc?.deadline ?? null})
    RETURNING id`;
  return d.id;
}

const q = (
  course: string,
  extra: Partial<DealListQuery> = {},
): DealListQuery => ({
  pipeline: "individual",
  course,
  page: 1,
  limit: 100,
  ...extra,
});

const totalsOf = (r: Awaited<ReturnType<typeof listDeals>>) =>
  Object.fromEntries(
    r.stageTotals.map((t) => [t.stage, [t.count, t.totalMyr]]),
  );

it("list: stageTotals equal a manual sum; every stage listed in order", async () => {
  const course = await newCourse();
  await insertDeal(course, { amount: "100.10" });
  await insertDeal(course, { amount: "200.25" });
  await insertDeal(course, { amount: null });
  await insertDeal(course, { stage: "qualified", amount: "50" });

  const r = await listDeals(q(course), admin);
  assert.deepEqual(
    r.stageTotals.map((t) => t.stage),
    ["new", "engaged", "qualified", "checkout_sent", "won", "lost"],
  );
  assert.deepEqual(totalsOf(r), {
    new: [3, "300.35"],
    engaged: [0, "0.00"],
    qualified: [1, "50.00"],
    checkout_sent: [0, "0.00"],
    won: [0, "0.00"],
    lost: [0, "0.00"],
  });
  assert.equal(r.data.length, 4);
  assert.equal(r.page.total, 4);
});

it("list: filter[stage] narrows cards but not stageTotals", async () => {
  const course = await newCourse();
  await insertDeal(course, { amount: "10" });
  await insertDeal(course, { stage: "qualified", amount: "20" });

  const all = await listDeals(q(course), admin);
  const one = await listDeals(q(course, { stage: "qualified" }), admin);
  assert.deepEqual(one.stageTotals, all.stageTotals);
  assert.deepEqual(
    one.data.map((d) => d.stage),
    ["qualified"],
  );
  assert.equal(one.page.total, 1);
});

it("list: owner, mine, funding and pipeline narrow cards and totals together", async () => {
  const course = await newCourse();
  await insertDeal(course, { amount: "10", owner: sales.id, funding: "hrdc" });
  await insertDeal(course, { amount: "20", owner: SEED_USERS.daphne });
  await insertDeal(course, { amount: "40" });
  await insertDeal(course, { pipeline: "corporate", amount: "80" });

  for (const extra of [
    { owner: sales.id },
    { mine: true },
    { funding: "hrdc" as const },
  ]) {
    const r = await listDeals(q(course, extra), sales);
    assert.equal(r.data.length, 1, JSON.stringify(extra));
    assert.deepEqual(totalsOf(r).new, [1, "10.00"]);
  }
  // A deal with no owner is not "mine" (proposal open question 6).
  const mineAsAdmin = await listDeals(q(course, { mine: true }), admin);
  assert.equal(mineAsAdmin.data.length, 0);

  const corporate = await listDeals(
    q(course, { pipeline: "corporate" }),
    admin,
  );
  assert.deepEqual(totalsOf(corporate).new, [1, "80.00"]);
  assert.equal(corporate.stageTotals[1].stage, "quotation_sent");
});

it("list: created date range uses Kuala Lumpur days, inclusive", async () => {
  const course = await newCourse();
  const id = await insertDeal(course, { amount: "5" });
  // 23:30 KL on 1 Sep = 15:30 UTC.
  await db()`UPDATE deal SET created_at = '2026-09-01T15:30:00Z' WHERE id = ${id}`;
  const count = async (extra: Partial<DealListQuery>) =>
    (await listDeals(q(course, extra), admin)).data.length;
  assert.equal(
    await count({ createdFrom: "2026-09-01", createdTo: "2026-09-01" }),
    1,
  );
  assert.equal(await count({ createdFrom: "2026-09-02" }), 0);
  assert.equal(await count({ createdTo: "2026-08-31" }), 0);
});

it("list: deleted deals excluded; oldest in stage first, ties by id", async () => {
  const course = await newCourse();
  const fresh = await insertDeal(course, { daysInStage: 1 });
  const old = await insertDeal(course, { daysInStage: 20 });
  const gone = await insertDeal(course, { daysInStage: 30, amount: "99" });
  await db()`UPDATE deal SET deleted_at = now() WHERE id = ${gone}`;

  const r = await listDeals(q(course), admin);
  assert.deepEqual(
    r.data.map((d) => d.id),
    [old, fresh],
  );
  assert.deepEqual(totalsOf(r).new, [2, "0.00"]);
  const card = r.data[0];
  assert.equal(card.course?.name, "Test course");
  assert.equal(card.owner, null);
  assert.equal(Number.isInteger(card.version), true);
});

it("lost reasons: active only, in sort order", async () => {
  const code = (n: string) => `t_${n}_${crypto.randomUUID()}`;
  const [b, a, off] = [code("b"), code("a"), code("off")];
  await db()`
    INSERT INTO lost_reason (code, label_en, sort_order, is_active) VALUES
      (${b}, 'B', 100001, true), (${a}, 'A', 100000, true), (${off}, 'Off', 99999, false)`;
  const codes = (await listLostReasons()).map((r) => r.code);
  assert.ok(codes.indexOf(a) >= 0 && codes.indexOf(a) < codes.indexOf(b));
  assert.ok(!codes.includes(off));
});

// ---------------------------------------------------------------------------
// Stage moves — spec §12.5, §12.6, §11.1 DealStageChanged.
// ---------------------------------------------------------------------------

const management: Viewer = { id: SEED_USERS.daphne, role: "management" };
const partTimer: Viewer = { id: SEED_USERS.leeYee, role: "part_time" };

async function newReason(isActive = true): Promise<string> {
  const [r] = await db()`
    INSERT INTO lost_reason (code, label_en, is_active)
    VALUES (${`t_${crypto.randomUUID()}`}, 'Test reason', ${isActive}) RETURNING id`;
  return r.id;
}

async function anyCompany(): Promise<string> {
  const [c] =
    await db()`SELECT id FROM company WHERE deleted_at IS NULL LIMIT 1`;
  return c.id;
}

async function dealRow(id: string) {
  const [d] = await db()`
    SELECT stage, won_at, lost_at, lost_reason_id,
           stage_changed_at = now() AS changed_now FROM deal WHERE id = ${id}`;
  return { ...d };
}

async function counts(id: string) {
  const [c] = await db()`
    SELECT (SELECT count(*)::int FROM deal_stage_history WHERE deal_id = ${id}) AS history,
           (SELECT count(*)::int FROM event_outbox WHERE aggregate_id = ${id}) AS outbox,
           (SELECT count(*)::int FROM audit_log WHERE entity = 'deal' AND entity_id = ${id}) AS audit`;
  return { ...c };
}

it("move: writes history, outbox payload and audit; server sets won_at", async () => {
  const id = await insertDeal(await newCourse(), { daysInStage: 5 });
  const r = await moveDealStage(id, { toStage: "won" }, admin);
  assert.ok(
    r.kind === "ok" && r.deal.stage === "won" && r.deal.lostReason === null,
  );

  const d = await dealRow(id);
  assert.ok(d.won_at && d.changed_now);
  assert.equal(d.lost_at, null);
  const [h] = await db()`
    SELECT from_stage, to_stage, changed_by FROM deal_stage_history WHERE deal_id = ${id}`;
  assert.deepEqual(
    { ...h },
    { from_stage: "new", to_stage: "won", changed_by: admin.id },
  );
  const [e] = await db()`
    SELECT type, aggregate_type, payload FROM event_outbox WHERE aggregate_id = ${id}`;
  assert.deepEqual(
    { ...e },
    {
      type: "DealStageChanged",
      aggregate_type: "deal",
      payload: {
        dealId: id,
        fromStage: "new",
        toStage: "won",
        byUserId: admin.id,
      },
    },
  );
  assert.equal((await counts(id)).audit, 1);
});

it("move: lost stores reason and lost_at; reopen clears both", async () => {
  const id = await insertDeal(await newCourse(), { stage: "qualified" });
  const reason = await newReason();
  const lost = await moveDealStage(
    id,
    { toStage: "lost", lostReasonId: reason },
    sales,
  );
  assert.ok(lost.kind === "ok");
  assert.equal(lost.deal.lostReason?.id, reason);
  assert.equal(lost.deal.lostReason?.labelEn, "Test reason");
  let d = await dealRow(id);
  assert.ok(d.lost_at && d.lost_reason_id === reason);

  const reopened = await moveDealStage(id, { toStage: "qualified" }, sales);
  assert.ok(reopened.kind === "ok" && reopened.deal.lostReason === null);
  d = await dealRow(id);
  assert.equal(d.lost_at, null);
  assert.equal(d.lost_reason_id, null);
  assert.ok(d.changed_now);
  const history = await db()`
    SELECT from_stage, to_stage FROM deal_stage_history WHERE deal_id = ${id}`;
  assert.deepEqual(history.map((h) => `${h.from_stage}>${h.to_stage}`).sort(), [
    "lost>qualified",
    "qualified>lost",
  ]);
});

it("move: lostReasonId on a non-lost move is ignored", async () => {
  const id = await insertDeal(await newCourse());
  const r = await moveDealStage(
    id,
    { toStage: "engaged", lostReasonId: await newReason() },
    admin,
  );
  assert.equal(r.kind, "ok");
  assert.equal((await dealRow(id)).lost_reason_id, null);
});

it("move: same stage is ok with no history, event or audit", async () => {
  const id = await insertDeal(await newCourse(), { stage: "engaged" });
  const before = await counts(id);
  const r = await moveDealStage(id, { toStage: "engaged" }, admin);
  assert.ok(r.kind === "ok" && r.deal.stage === "engaged");
  assert.deepEqual(await counts(id), before);
});

it("move: every 422 leaves the deal, history and outbox unchanged", async () => {
  const course = await newCourse();
  const company = await anyCompany();
  const individual = await insertDeal(course, { stage: "qualified" });
  const corporate = await insertDeal(course, {
    pipeline: "corporate",
    stage: "new",
    company,
    funding: "company",
  });
  const hrdc = await insertDeal(course, {
    pipeline: "corporate",
    stage: "quotation_sent",
    company,
    headcount: 5,
    funding: "hrdc",
    hrdc: { ref: "G-1", approval: null, deadline: "2026-11-01" },
  });
  const cases: [string, string, string | undefined, string, string[]?][] = [
    [individual, "quotation_sent", undefined, "invalid_stage"],
    [individual, "archived", undefined, "invalid_stage"],
    [individual, "lost", undefined, "lost_reason_required"],
    [individual, "lost", await newReason(false), "lost_reason_required"],
    [individual, "lost", crypto.randomUUID(), "lost_reason_required"],
    [
      corporate,
      "approved",
      undefined,
      "corporate_fields_missing",
      ["headcount"],
    ],
    [hrdc, "claim", undefined, "hrdc_fields_missing", ["jd14At"]],
  ];
  for (const [id, toStage, lostReasonId, code, missing] of cases) {
    const before = { deal: await dealRow(id), counts: await counts(id) };
    const r = await moveDealStage(id, { toStage, lostReasonId }, admin);
    const pipeline = id === individual ? "individual" : "corporate";
    assert.deepEqual(
      r,
      { kind: "rule", code, missing, pipeline },
      `${toStage} ${code}`,
    );
    assert.deepEqual(
      { deal: await dealRow(id), counts: await counts(id) },
      before,
    );
  }
});

it("move: a failed history insert rolls back the deal and the outbox", async () => {
  const id = await insertDeal(await newCourse());
  const sql = db();
  // forbid_change() raises on any row it fires for (migration 001).
  await sql`CREATE TRIGGER deals_test_fail BEFORE INSERT ON deal_stage_history
            FOR EACH ROW EXECUTE FUNCTION forbid_change()`;
  await sql`SAVEPOINT move`;
  await assert.rejects(moveDealStage(id, { toStage: "engaged" }, admin));
  await sql`ROLLBACK TO SAVEPOINT move`;
  assert.equal((await dealRow(id)).stage, "new");
  assert.deepEqual(await counts(id), { history: 0, outbox: 0, audit: 0 });
});

it("move: management and part_time are refused; unknown or deleted deal is 404", async () => {
  const id = await insertDeal(await newCourse());
  for (const viewer of [management, partTimer])
    assert.deepEqual(await moveDealStage(id, { toStage: "engaged" }, viewer), {
      kind: "forbidden",
    });
  assert.equal((await dealRow(id)).stage, "new");
  assert.deepEqual(await counts(id), { history: 0, outbox: 0, audit: 0 });

  const nf = { kind: "not_found" };
  assert.deepEqual(await moveDealStage("nope", { toStage: "won" }, admin), nf);
  assert.deepEqual(
    await moveDealStage(crypto.randomUUID(), { toStage: "won" }, admin),
    nf,
  );
  await db()`UPDATE deal SET deleted_at = now() WHERE id = ${id}`;
  assert.deepEqual(await moveDealStage(id, { toStage: "engaged" }, admin), nf);
});

// The submit-by reminder: open until the company has applied or the grant is in.
const hrdcTasks = (id: string) => db()`
  SELECT assigned_user_id, is_cancelled, done_by, done_at,
         (due_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date::text AS due
  FROM task WHERE deal_id = ${id} AND type = 'hrdc_deadline' ORDER BY created_at, done_at NULLS LAST`;

const readyDeal = async (stage: string, deadline: string | null = null) =>
  insertDeal(await newCourse(), {
    pipeline: "corporate",
    stage,
    company: await anyCompany(),
    headcount: 5,
    funding: "hrdc",
    owner: sales.id,
    hrdc: { ref: "G-1", approval: "2026-12-28", deadline },
  });

it("move: the reminder waits through Quotation sent; Grant approved completes it", async () => {
  const id = await readyDeal("approved", "2026-12-24");
  await db()`UPDATE deal SET hrdc_grant_ref = NULL WHERE id = ${id}`;
  const move = async (toStage: string) =>
    assert.equal((await moveDealStage(id, { toStage }, sales)).kind, "ok");

  await move("new");
  let t = await hrdcTasks(id);
  assert.equal(t.length, 1);
  assert.equal(t[0].assigned_user_id, sales.id);
  assert.equal(t[0].due, "2026-12-24");
  assert.equal(t[0].done_at, null);

  await move("quotation_sent");
  t = await hrdcTasks(id);
  assert.equal(t.length, 1);
  assert.equal(t[0].done_at, null);

  await move("approved");
  t = await hrdcTasks(id);
  assert.notEqual(t[0].done_at, null);
  assert.equal(t[0].done_by, sales.id);
  assert.equal(t[0].is_cancelled, false); // done, not withdrawn

  // No date, or a Grant ID already in: no reminder.
  const noDate = await readyDeal("quotation_sent");
  await moveDealStage(noDate, { toStage: "new" }, sales);
  assert.equal((await hrdcTasks(noDate)).length, 0);
  const applied = await readyDeal("approved", "2026-12-24");
  await moveDealStage(applied, { toStage: "new" }, sales);
  assert.equal((await hrdcTasks(applied)).length, 0);
});

it("move: losing a waiting HRDC deal withdraws its reminder", async () => {
  const id = await readyDeal("quotation_sent", "2026-12-24");
  await db()`UPDATE deal SET hrdc_grant_ref = NULL WHERE id = ${id}`;
  await moveDealStage(id, { toStage: "new" }, sales);
  const lostReasonId = await newReason(true);
  assert.equal(
    (await moveDealStage(id, { toStage: "lost", lostReasonId }, sales)).kind,
    "ok",
  );
  const [t] = await hrdcTasks(id);
  assert.notEqual(t.done_at, null);
  assert.equal(t.is_cancelled, true);
});

it("move: only Finance or a super admin moves an HRDC deal to Money in", async () => {
  const id = await readyDeal("claim");
  await db()`UPDATE deal SET hrdc_jd14_at = now(), hrdc_claimed_at = now() WHERE id = ${id}`;
  const refused = await moveDealStage(id, { toStage: "won" }, sales);
  assert.ok(refused.kind === "rule" && refused.code === "finance_only");
  assert.equal((await dealRow(id)).stage, "claim");

  assert.equal(
    (await moveDealStage(id, { toStage: "won" }, finance)).kind,
    "ok",
  );
  const d = await dealRow(id);
  assert.equal(d.stage, "won");
  assert.notEqual(d.won_at, null);
});

it("move: Finance moves HRDC deals, not Individual ones", async () => {
  const hrdc = await readyDeal("quotation_sent");
  assert.equal(
    (await moveDealStage(hrdc, { toStage: "approved" }, finance)).kind,
    "ok",
  );
  const ind = await insertDeal(await newCourse());
  assert.deepEqual(await moveDealStage(ind, { toStage: "engaged" }, finance), {
    kind: "forbidden",
  });
  assert.equal((await dealRow(ind)).stage, "new");
});

// §12.5 (v1.6): a won deal with live money can't leave won.
async function wonDeal(): Promise<string> {
  const id = await insertDeal(await newCourse());
  assert.equal((await moveDealStage(id, { toStage: "won" }, admin)).kind, "ok");
  return id;
}

async function pay(dealId: string, status: string, viaEnrolment = false) {
  const sql = db();
  let enrolmentId: string | null = null;
  if (viaEnrolment) {
    const [e] = await sql`
      INSERT INTO enrolment (person_id, class_id, deal_id)
      SELECT d.person_id, (SELECT id FROM class LIMIT 1), d.id
      FROM deal d WHERE d.id = ${dealId}
      RETURNING id`;
    enrolmentId = e.id;
  }
  // Migration 009: paid statuses need paid_at, the refunded amount must fit
  // the status, and refunded_at is set exactly when something was refunded.
  const paid = ["succeeded", "partially_refunded", "refunded"].includes(status);
  const refunded =
    status === "refunded" ? 100 : status === "partially_refunded" ? 40 : 0;
  await sql`
    INSERT INTO payment (enrolment_id, deal_id, method, status, amount_myr,
                         refunded_amount_myr, paid_at, refunded_at)
    VALUES (${enrolmentId}, ${viaEnrolment ? null : dealId}, 'stripe_card', ${status},
            100, ${refunded}, ${paid ? new Date() : null},
            ${refunded > 0 ? new Date() : null})`;
}

it("move: leaving won with a live payment is 409 deal_has_payment", async () => {
  for (const [status, viaEnrolment] of [
    ["succeeded", false],
    ["succeeded", true],
    ["partially_refunded", false],
    ["pending", false],
  ] as const) {
    const id = await wonDeal();
    await pay(id, status, viaEnrolment);
    const before = await counts(id);
    assert.deepEqual(
      await moveDealStage(id, { toStage: "checkout_sent" }, admin),
      { kind: "deal_has_payment" },
      `${status} via enrolment: ${viaEnrolment}`,
    );
    assert.equal((await dealRow(id)).stage, "won");
    assert.deepEqual(await counts(id), before);
  }
});

it("move: leaving won is allowed when every payment is refunded or failed", async () => {
  const id = await wonDeal();
  await pay(id, "refunded");
  await pay(id, "failed", true);
  assert.equal(
    (await moveDealStage(id, { toStage: "qualified" }, admin)).kind,
    "ok",
  );
  const d = await dealRow(id);
  assert.equal(d.stage, "qualified");
  assert.equal(d.won_at, null);
});

it("move: invalid_stage still wins over deal_has_payment", async () => {
  const id = await wonDeal();
  await pay(id, "succeeded");
  assert.deepEqual(
    await moveDealStage(id, { toStage: "quotation_sent" }, admin),
    {
      kind: "rule",
      code: "invalid_stage",
      missing: undefined,
      pipeline: "individual",
    },
  );
});

// Incomplete corporate deals (§12.5 surfaced on the board, 9.5). The 001
// CHECK means only new and lost can hold one.
it("list: missingFields names the empty corporate fields", async () => {
  const course = await newCourse();
  const [co] = await db()`
    INSERT INTO company (legal_name) VALUES (${`Co ${crypto.randomUUID()}`}) RETURNING id`;
  const corp = { pipeline: "corporate" as const, company: co.id };

  await insertDeal(course, { ...corp, stage: "new" }); // headcount + funding missing
  await insertDeal(course, {
    ...corp,
    stage: "new",
    headcount: 5,
    funding: "hrdc",
  });
  await insertDeal(course, {
    ...corp,
    stage: "quotation_sent",
    headcount: 5,
    funding: "hrdc",
  });
  // Individual deals are never gated, however empty.
  await insertDeal(course, { stage: "new" });

  const corpRows = await listDeals(q(course, { pipeline: "corporate" }), admin);
  // Picked by content, not position: the two New deals share
  // stage_changed_at here, so their order is a tie-break on a random id.
  const waiting = corpRows.data.filter((d) => d.stage === "new");
  assert.equal(waiting.length, 2);
  assert.deepEqual(waiting.map((d) => d.missingFields.join(",")).sort(), [
    "",
    "headcount,fundingType",
  ]);
  assert.deepEqual(
    corpRows.data.find((d) => d.stage === "quotation_sent")!.missingFields,
    [],
  );

  const ind = await listDeals(q(course), admin);
  assert.deepEqual(ind.data[0].missingFields, []);
});

it("list: an incomplete lost deal is not marked", async () => {
  const course = await newCourse();
  const [reason] =
    await db()`SELECT id FROM lost_reason WHERE is_active LIMIT 1`;
  // lost needs lost_at and a reason (001 CHECKs), so it bypasses insertDeal.
  await db()`
    INSERT INTO deal (pipeline, stage, person_id, course_id, lost_at, lost_reason_id)
    VALUES ('corporate', 'lost', ${await anyPerson()}, ${course}, now(), ${reason.id})`;

  const r = await listDeals(q(course, { pipeline: "corporate" }), admin);
  assert.equal(r.data.length, 1);
  // Incomplete, but not going forward — marking it would be noise.
  assert.deepEqual(r.data[0].missingFields, []);

  const inc = await listDeals(
    q(course, { pipeline: "corporate", incomplete: true }),
    admin,
  );
  assert.deepEqual(inc.data, []);
});

it("list: filter[incomplete] narrows cards and stageTotals together", async () => {
  const course = await newCourse();
  const [co] = await db()`
    INSERT INTO company (legal_name) VALUES (${`Co ${crypto.randomUUID()}`}) RETURNING id`;
  const corp = { pipeline: "corporate" as const, company: co.id };

  await insertDeal(course, { ...corp, stage: "new", amount: "10" });
  await insertDeal(course, { ...corp, stage: "new", amount: "20" });
  await insertDeal(course, {
    ...corp,
    stage: "new",
    headcount: 5,
    funding: "company",
    amount: "40",
  });
  await insertDeal(course, {
    ...corp,
    stage: "quotation_sent",
    headcount: 5,
    funding: "company",
    amount: "80",
  });

  const r = await listDeals(
    q(course, { pipeline: "corporate", incomplete: true }),
    admin,
  );
  assert.deepEqual(r.data.map((d) => d.stage).sort(), ["new", "new"]);
  assert.equal(r.page.total, 2);
  assert.deepEqual(totalsOf(r), {
    new: [2, "30.00"],
    quotation_sent: [0, "0.00"],
    approved: [0, "0.00"],
    claim: [0, "0.00"],
    won: [0, "0.00"],
    lost: [0, "0.00"],
  });
});

it("list: filter[incomplete] on the individual pipeline is empty, not an error", async () => {
  const course = await newCourse();
  await insertDeal(course, { stage: "new", amount: "10" });

  const r = await listDeals(q(course, { incomplete: true }), admin);
  assert.deepEqual(r.data, []);
  assert.equal(r.page.total, 0);
  assert.deepEqual(
    r.stageTotals.map((t) => t.count),
    [0, 0, 0, 0, 0, 0],
  );
});
