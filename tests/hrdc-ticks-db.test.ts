// The JD14 and claim ticks on an HRDC deal, and its participants (22 Dec 2026).
// Each test rolls back. Skipped when DATABASE_URL isn't set.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import type { Viewer } from "../lib/auth/permissions.ts";
import { getDealDetail, updateDeal } from "../lib/deals/detail-service.ts";
import { setHrdcTick } from "../lib/deals/hrdc-ticks.ts";
import { moveDealStage } from "../lib/deals/stage-service.ts";
import { listRoster } from "../lib/classes/roster.ts";
import {
  createEnrolment,
  getEnrolment,
  transferEnrolment,
} from "../lib/enrolments/service.ts";
import { stageSql } from "../lib/people/lifecycle.ts";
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
const marketing: Viewer = { id: SEED_USERS.daphne, role: "marketing" };

async function person(ic: string | null = null): Promise<string> {
  const [p] = await db()`
    INSERT INTO person (full_name, email, ic_number)
    VALUES ('Tan Mei Ling', ${`${crypto.randomUUID()}@lead.test`}, ${ic}) RETURNING id`;
  return p.id;
}

async function course(): Promise<string> {
  const [c] = await db()`
    INSERT INTO course (code, name_en, track, duration_days)
    VALUES (${`T-${crypto.randomUUID()}`}, 'Test course', 'workshop', 1) RETURNING id`;
  return c.id;
}

async function deal(stage: string, pipeline = "corporate", courseId?: string) {
  const [c] = await db()`
    INSERT INTO company (legal_name) VALUES (${`Co ${crypto.randomUUID()}`}) RETURNING id`;
  const personId = await person();
  const [d] = await db()`
    INSERT INTO deal (pipeline, stage, person_id, company_id, course_id, headcount,
                      funding_type, hrdc_grant_ref, hrdc_approval_date)
    VALUES (${pipeline}, ${stage}, ${personId}, ${c.id}, ${courseId ?? (await course())}, 2,
            'hrdc', 'G-1', '2026-12-28')
    RETURNING id, version::int AS version`;
  return { id: d.id as string, version: d.version as number, personId };
}

const read = async (id: string, viewer = admin) => {
  const r = await getDealDetail(id, viewer);
  assert.ok(r.kind === "ok");
  return r.deal;
};

it("JD14: sales tick it; when and who are kept and audited", async () => {
  const d = await deal("approved");
  const r = await setHrdcTick(d.id, "jd14", true, d.version, sales);
  assert.ok(r.kind === "ok");
  assert.ok(r.deal.hrdc.jd14?.at);
  assert.ok(r.deal.hrdc.jd14?.by);
  assert.equal(r.deal.hrdc.claimed, null);
  const audit = await db()`
    SELECT user_id FROM audit_log
    WHERE entity = 'deal' AND entity_id = ${d.id} AND after ? 'hrdc_jd14_at'`;
  assert.equal(audit.length, 1);
  assert.equal(audit[0].user_id, sales.id);

  // The tick moved it to Claim, which rests on it.
  assert.equal(r.deal.stage, "claim");
  await moveDealStage(d.id, { toStage: "approved" }, sales);
  const { version } = await read(d.id);
  const off = await setHrdcTick(d.id, "jd14", false, version, sales);
  assert.ok(off.kind === "ok" && off.deal.hrdc.jd14 === null);
});

it("claim submitted: Finance only; marketing ticks nothing", async () => {
  const d = await deal("approved");
  assert.equal(
    (await setHrdcTick(d.id, "claimed", true, d.version, sales)).kind,
    "forbidden",
  );
  assert.equal(
    (await setHrdcTick(d.id, "jd14", true, d.version, marketing)).kind,
    "forbidden",
  );
  const r = await setHrdcTick(d.id, "claimed", true, d.version, finance);
  assert.ok(r.kind === "ok" && r.deal.hrdc.claimed);
});

it("an old version is stale; an Individual deal has no ticks", async () => {
  const d = await deal("approved");
  assert.equal(
    (await setHrdcTick(d.id, "jd14", true, d.version - 1, admin)).kind,
    "stale",
  );
  const ind = await deal("new", "individual");
  assert.equal(
    (await setHrdcTick(ind.id, "jd14", true, ind.version, admin)).kind,
    "invalid",
  );
});

it("a tick the stage rests on stays until the deal moves back", async () => {
  const d = await deal("approved");
  const on = await setHrdcTick(d.id, "jd14", true, d.version, admin);
  assert.ok(on.kind === "ok");
  assert.equal(
    (await moveDealStage(d.id, { toStage: "claim" }, admin)).kind,
    "ok",
  );
  const v = (await read(d.id)).version;
  const r = await setHrdcTick(d.id, "jd14", false, v, admin);
  assert.ok(r.kind === "invalid");
  assert.equal(Object.values(r.fields)[0], "Move the deal back a stage first.");
});

it("Money in back to Claim keeps both ticks and clears the date", async () => {
  const d = await deal("claim");
  await db()`UPDATE deal SET hrdc_jd14_at = now(), hrdc_claimed_at = now() WHERE id = ${d.id}`;
  assert.equal(
    (await moveDealStage(d.id, { toStage: "won" }, finance)).kind,
    "ok",
  );
  assert.ok((await read(d.id)).wonAt);
  assert.equal(
    (await moveDealStage(d.id, { toStage: "claim" }, finance)).kind,
    "ok",
  );
  const after = await read(d.id);
  assert.equal(after.wonAt, null);
  assert.ok(after.hrdc.jd14 && after.hrdc.claimed);
});

it("an HRDC deal takes a second person's seat; an Individual deal doesn't", async () => {
  const courseId = await course();
  const [cls] = await db()`
    INSERT INTO class (code, course_id, start_date, end_date, start_time, end_time,
                       mode, online_url, language, capacity, status)
    SELECT ${`T-${crypto.randomUUID()}`}, ${courseId}, start_date, end_date, start_time,
           end_time, 'online', 'https://example.test', language, 10, 'open'
    FROM class LIMIT 1 RETURNING id`;
  const staff = await person("900101-14-5678");
  const seat = (dealId: string, personId: string) =>
    createEnrolment(
      {
        personId,
        classId: cls.id,
        dealId,
        status: "payment_pending",
        payerType: "company",
      },
      finance,
    );

  const hrdc = await deal("quotation_sent", "corporate", courseId);
  assert.equal((await seat(hrdc.id, staff)).kind, "created");
  const [e] = (await read(hrdc.id)).enrolments;
  assert.equal(e.personId, staff);
  assert.equal(e.personName, "Tan Mei Ling");
  assert.equal(e.icNumber, "900101-14-5678");
  // Roles that see contact details masked don't see the IC number either.
  assert.equal((await read(hrdc.id, marketing)).enrolments[0].icNumber, "••••");

  const ind = await deal("new", "individual", courseId);
  assert.equal((await seat(ind.id, await person())).kind, "not_found");
});

it("an HRDC deal takes over a company seat added before it, even in a full class", async () => {
  const courseId = await course();
  const [cls] = await db()`
    INSERT INTO class (code, course_id, start_date, end_date, start_time, end_time,
                       mode, online_url, language, capacity, status)
    SELECT ${`T-${crypto.randomUUID()}`}, ${courseId}, start_date, end_date, start_time,
           end_time, 'online', 'https://example.test', language, 2, 'open'
    FROM class LIMIT 1 RETURNING id`;
  const add = (personId: string, payer: "company" | "self", dealId?: string) =>
    createEnrolment(
      {
        personId,
        classId: cls.id,
        dealId,
        status: "payment_pending",
        payerType: payer,
      },
      finance,
    );
  const staff = await person();
  const self = await person();
  const old = await add(staff, "company");
  assert.ok(old.kind === "created");
  await db()`UPDATE enrolment SET remark = 'Keep me' WHERE id = ${old.id}`;
  assert.equal((await add(self, "self")).kind, "created");

  // Another person's own deal doesn't take it.
  const ind = await deal("new", "individual", courseId);
  assert.notEqual((await add(staff, "company", ind.id)).kind, "created");

  // The class is full now: the seat is theirs already, so none is needed.
  const hrdc = await deal("quotation_sent", "corporate", courseId);
  const linked = await add(staff, "company", hrdc.id);
  assert.ok(linked.kind === "created");
  assert.equal(linked.id, old.id);
  const [e] = await db()`
    SELECT deal_id, status, remark FROM enrolment WHERE id = ${old.id}`;
  assert.deepEqual(
    { ...e },
    { deal_id: hrdc.id, status: "payment_pending", remark: "Keep me" },
  );
  const seen = await read(hrdc.id);
  assert.equal(seen.enrolments.length, 1);
  assert.equal(seen.class?.id, cls.id);
  const [{ events }] = await db()`
    SELECT count(*)::int AS events FROM event_outbox
    WHERE aggregate_id = ${old.id} AND type = 'EnrolmentCreated'`;
  assert.equal(events, 1);
  const [audit] = await db()`
    SELECT after FROM audit_log
    WHERE entity = 'enrolment' AND entity_id = ${old.id} AND action = 'update'`;
  assert.equal(audit.after.deal_id, hrdc.id);

  // A seat on another deal, or one they pay for themselves, stays put.
  await db()`UPDATE class SET capacity = 9 WHERE id = ${cls.id}`;
  const other = await deal("new", "corporate", courseId);
  assert.equal((await add(staff, "company", other.id)).kind, "duplicate");
  assert.equal((await add(self, "company", other.id)).kind, "duplicate");
});

it("only Finance takes a deal out of Money in", async () => {
  const d = await deal("claim");
  await db()`UPDATE deal SET hrdc_jd14_at = now(), hrdc_claimed_at = now() WHERE id = ${d.id}`;
  assert.equal(
    (await moveDealStage(d.id, { toStage: "won" }, finance)).kind,
    "ok",
  );
  const no = await moveDealStage(d.id, { toStage: "claim" }, sales);
  assert.ok(no.kind === "rule" && no.code === "finance_only");
  assert.equal((await read(d.id)).stage, "won");
  assert.equal(
    (await moveDealStage(d.id, { toStage: "claim" }, finance)).kind,
    "ok",
  );
});

it("saving an Individual deal already funded by HRDC moves it to the HRDC board", async () => {
  const d = await deal("engaged", "individual");
  const r = await updateDeal(d.id, { fundingType: "hrdc" }, d.version, sales);
  assert.equal(r.kind, "ok");
  const after = await read(d.id);
  assert.equal(after.pipeline, "corporate");
  assert.equal(after.stage, "new");
});

it("paying for a participant's seat makes them the student, not the contact", async () => {
  const d = await deal("claim");
  const staff = await person();
  const [c] = await db()`
    INSERT INTO class (course_id, code, start_date, end_date, capacity, price_myr, status, language,
                       mode, online_url)
    VALUES (${await course()}, ${`C-${crypto.randomUUID()}`}, '2027-02-01', '2027-02-01', 10, 3200, 'open', 'en',
            'online', 'https://example.test')
    RETURNING id`;
  const [e] = await db()`
    INSERT INTO enrolment (person_id, class_id, deal_id, status)
    VALUES (${staff}, ${c.id}, ${d.id}, 'payment_pending') RETURNING id`;
  await db()`
    INSERT INTO payment (enrolment_id, deal_id, method, status, amount_myr, paid_at)
    VALUES (${e.id}, ${d.id}, 'stripe_card', 'succeeded', 3200, now())`;
  const stage = async (id: string) =>
    (
      await db()`SELECT ${stageSql(db())} AS s FROM person p WHERE p.id = ${id}`
    )[0].s;
  assert.equal(await stage(staff), "student");
  assert.equal(await stage(d.personId), "lead");
});

it("the class is picked by hand until someone has a seat, and only of the deal's course", async () => {
  const newClass = async (courseId: string, status = "open") => {
    const [c] = await db()`
      INSERT INTO class (course_id, code, start_date, end_date, language, mode,
                         online_url, capacity, price_myr, status)
      VALUES (${courseId}, ${`T-${crypto.randomUUID()}`}, '2027-06-01', '2027-06-01',
              'en', 'online', 'https://example.com', 10, 100, ${status}) RETURNING id`;
    return c.id as string;
  };
  const own = await course();
  const other = await course();
  const d = await deal("new", "corporate", own);
  const [a, b, foreign, gone] = [
    await newClass(own),
    await newClass(own),
    await newClass(other),
    await newClass(own, "cancelled"),
  ];
  const save = async (patch: Parameters<typeof updateDeal>[1]) =>
    updateDeal(d.id, patch, (await read(d.id)).version, finance);

  assert.equal((await save({ classId: a })).kind, "ok");
  assert.equal((await read(d.id)).class?.id, a);
  for (const classId of [foreign, gone, crypto.randomUUID()])
    assert.equal((await save({ classId })).kind, "invalid");
  // Another course takes the old course's class off; both can change at once.
  assert.equal((await save({ courseId: other })).kind, "ok");
  assert.equal((await read(d.id)).class, null);
  assert.equal((await save({ courseId: own, classId: b })).kind, "ok");
  // Naming the old class again doesn't keep it on another course.
  assert.equal((await save({ courseId: other, classId: b })).kind, "ok");
  assert.equal((await read(d.id)).class, null);
  assert.equal((await save({ courseId: own, classId: b })).kind, "ok");

  await db()`
    INSERT INTO enrolment (person_id, class_id, deal_id, status)
    VALUES (${d.personId}, ${b}, ${d.id}, 'payment_pending')`;
  assert.equal((await save({ classId: a })).kind, "invalid");
  assert.equal((await save({ classId: null })).kind, "invalid");
  assert.equal((await save({ classId: b, headcount: 3 })).kind, "ok");
  await db()`UPDATE enrolment SET status = 'cancelled' WHERE deal_id = ${d.id}`;
  assert.equal((await save({ classId: a })).kind, "ok");
});

async function seat(
  dealId: string | null,
  classId: string,
  status = "payment_pending",
  payer = "company",
): Promise<string> {
  const [e] = await db()`
    INSERT INTO enrolment (person_id, class_id, deal_id, status, payer_type, cancelled_reason)
    VALUES (${await person()}, ${classId}, ${dealId}, ${status}, ${payer},
            ${status === "cancelled" ? "test" : null}) RETURNING id`;
  return e.id;
}

const newClass = async (courseId: string): Promise<string> => {
  const [k] = await db()`
    INSERT INTO class (code, course_id, start_date, end_date, status, capacity, language, mode,
                       venue_name, venue_address, city)
    VALUES (${`K-${crypto.randomUUID()}`}, ${courseId}, '2099-01-05', '2099-01-05',
            'open', 30, 'en', 'in_person', 'V', 'A', 'KL') RETURNING id`;
  return k.id;
};

const statusOf = async (id: string) =>
  (await db()`SELECT status FROM enrolment WHERE id = ${id}`)[0].status;

it("grant approved: this deal's waiting seats are confirmed, once, and nobody else's", async () => {
  const courseId = await course();
  const classId = await newClass(courseId);
  const d = await deal("quotation_sent", "corporate", courseId);
  const other = await deal("quotation_sent", "corporate", courseId);
  const mine = [await seat(d.id, classId), await seat(d.id, classId)];
  const cancelled = await seat(d.id, classId, "cancelled");
  const selfPaid = await seat(d.id, classId, "payment_pending", "self");
  const theirs = await seat(other.id, classId);
  const unlinked = await seat(null, classId);

  await moveDealStage(d.id, { toStage: "approved" }, finance);
  for (const id of mine) assert.equal(await statusOf(id), "confirmed");
  assert.equal(await statusOf(cancelled), "cancelled");
  for (const id of [selfPaid, theirs, unlinked])
    assert.equal(await statusOf(id), "payment_pending");

  // Back and forth again: still one event and one audit row a seat.
  await moveDealStage(d.id, { toStage: "quotation_sent" }, finance);
  assert.equal(await statusOf(mine[0]), "confirmed");
  await moveDealStage(d.id, { toStage: "approved" }, finance);
  const events = await db()`
    SELECT payload, created_by FROM event_outbox
    WHERE type = 'EnrolmentConfirmed' AND aggregate_id = ${mine[0]}`;
  assert.equal(events.length, 1);
  assert.equal(events[0].payload.enrolmentId, mine[0]);
  assert.equal(events[0].payload.classId, classId);
  assert.equal(events[0].created_by, finance.id);
  const audit = await db()`
    SELECT user_id FROM audit_log
    WHERE entity = 'enrolment' AND entity_id = ${mine[0]} AND after->>'status' = 'confirmed'`;
  assert.equal(audit.length, 1);
  assert.equal(audit[0].user_id, finance.id);
});

it("a move before the grant confirms nothing; an approval date does", async () => {
  const courseId = await course();
  const classId = await newClass(courseId);
  const d = await deal("new", "corporate", courseId);
  const id = await seat(d.id, classId);
  await db()`UPDATE deal SET hrdc_approval_date = NULL WHERE id = ${d.id}`;
  await moveDealStage(d.id, { toStage: "quotation_sent" }, sales);
  assert.equal(await statusOf(id), "payment_pending");
  const { version } = await read(d.id);
  const r = await updateDeal(
    d.id,
    { hrdcApprovalDate: "2026-12-29" },
    version,
    finance,
  );
  assert.ok(r.kind === "ok", r.kind);
  assert.equal(await statusOf(id), "confirmed");
});

it("a participant added after the grant is approved is confirmed too", async () => {
  const courseId = await course();
  const classId = await newClass(courseId);
  const d = await deal("approved", "corporate", courseId);
  const add = async (personId: string, dealId?: string) =>
    createEnrolment(
      {
        personId,
        classId,
        dealId,
        status: "payment_pending",
        payerType: "company",
      },
      admin,
    );
  const r = await add(await person(), d.id);
  assert.ok(r.kind === "created");
  const [row] = await db()`
    SELECT status, version::int AS version FROM enrolment WHERE id = ${r.id}`;
  assert.deepEqual({ ...row }, { status: "confirmed", version: r.version });

  // An older seat the deal takes over.
  const old = await person();
  const first = await add(old);
  assert.ok(first.kind === "created");
  assert.equal(await statusOf(first.id), "payment_pending");
  const linked = await add(old, d.id);
  assert.ok(linked.kind === "created" && linked.id === first.id);
  assert.equal(await statusOf(first.id), "confirmed");
});

it("a seat added through an HRDC deal is HRDC-funded, with its company on the roster", async () => {
  const courseId = await course();
  const classId = await newClass(courseId);
  const d = await deal("quotation_sent", "corporate", courseId);
  const [co] = await db()`
    SELECT c.legal_name FROM deal d JOIN company c ON c.id = d.company_id WHERE d.id = ${d.id}`;
  const add = (
    personId: string,
    dealId?: string,
    payerType: "company" | "self" = "company",
  ) =>
    createEnrolment(
      { personId, classId, dealId, status: "payment_pending", payerType },
      admin,
    );
  const rowOf = async (id: string) =>
    (await listRoster(classId, finance)).find((r) => r.id === id)!;

  const viaDeal = await add(await person(), d.id);
  const noDeal = await add(await person());
  const selfPaid = await add(await person(), d.id, "self");
  assert.ok(viaDeal.kind === "created" && noDeal.kind === "created");
  assert.ok(selfPaid.kind === "created");
  const row = await rowOf(viaDeal.id);
  assert.equal(row.fundingType, "hrdc");
  assert.equal(row.paymentStatus, "hrdc");
  assert.equal(row.companyName, co.legal_name);
  // The enrolment page says the same as the roster.
  const page = await getEnrolment(viaDeal.id, finance);
  assert.equal(page?.paymentStatus, "hrdc");
  assert.equal(page?.companyName, co.legal_name);
  assert.equal(page?.dealId, d.id);
  assert.equal(
    (await getEnrolment(noDeal.id, finance))?.paymentStatus,
    "unpaid",
  );
  assert.equal((await rowOf(noDeal.id)).fundingType, null);
  assert.equal((await rowOf(noDeal.id)).companyName, null);
  assert.equal((await rowOf(selfPaid.id)).fundingType, null);

  // An older seat the deal takes over; a funding already set stays.
  const old = await person();
  const first = await add(old);
  assert.ok(first.kind === "created");
  await add(old, d.id);
  assert.equal((await rowOf(first.id)).fundingType, "hrdc");
  const guest = await person();
  const free = await add(guest);
  assert.ok(free.kind === "created");
  await db()`UPDATE enrolment SET funding_type = 'guest' WHERE id = ${free.id}`;
  await add(guest, d.id);
  assert.equal((await rowOf(free.id)).fundingType, "guest");

  // Approved: the payment says so, and another date keeps the funding.
  await moveDealStage(d.id, { toStage: "approved" }, finance);
  const approved = await rowOf(viaDeal.id);
  assert.equal(approved.paymentStatus, "hrdc_approved");
  assert.equal(
    (await getEnrolment(viaDeal.id, finance))?.paymentStatus,
    "hrdc_approved",
  );
  const moved = await transferEnrolment(
    viaDeal.id,
    { toClassId: await newClass(courseId) },
    approved.version,
    admin,
  );
  assert.ok(moved.kind !== "stale" && moved.kind !== "forbidden", moved.kind);
  const [after] = await db()`
    SELECT n.funding_type FROM enrolment o
    JOIN enrolment n ON n.id = o.transferred_to_enrolment_id WHERE o.id = ${viaDeal.id}`;
  assert.equal(after.funding_type, "hrdc");
});
