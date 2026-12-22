// "Change a field, then look everywhere it should show" (22 Dec 2026 test
// round). Each test edits one record through the same service the API calls,
// then reads it back through every list, detail and total that is meant to
// show that value, and checks the old value is gone. The existing *-db tests
// check one screen at a time; this file checks that the screens agree.
// Each test rolls back. Skipped when DATABASE_URL isn't set.
import { after } from "node:test";
import assert from "node:assert/strict";
import type { Viewer } from "../lib/auth/permissions.ts";
import {
  listCompanies,
  getCompanyDetail,
  updateCompany,
} from "../lib/companies/service.ts";
import { getClass, listClasses, updateClass } from "../lib/classes/service.ts";
import { listRoster } from "../lib/classes/roster.ts";
import { updateCourse, listCourses } from "../lib/courses/service.ts";
import { listDeals } from "../lib/deals/service.ts";
import { getDealDetail, updateDeal } from "../lib/deals/detail-service.ts";
import { moveDealStage } from "../lib/deals/stage-service.ts";
import { listEnrolments } from "../lib/enrolments/list.ts";
import { changeEnrolmentStatus, setRemark } from "../lib/enrolments/service.ts";
import { getPersonDetail, updatePerson } from "../lib/people/detail-service.ts";
import { listPeople } from "../lib/people/service.ts";
import { closeDb, db } from "../lib/sql.ts";
import { classListQuerySchema } from "../lib/validation/class-query.ts";
import { companyListQuerySchema } from "../lib/validation/company.ts";
import { dealListQuerySchema } from "../lib/validation/deal.ts";
import { enrolmentListQuerySchema } from "../lib/validation/enrolment-query.ts";
import { peopleListQuerySchema } from "../lib/validation/people-query.ts";
import { courseListQuerySchema } from "../lib/validation/course.ts";
import { SEED_USERS } from "../scripts/seed-ids.ts";
import {
  enrol,
  it,
  newClass,
  newCourse,
  newPerson,
  newUser,
  pay,
} from "./seed.ts";
import { listEnquiries } from "../lib/enquiries/list.ts";
import { enquiryDetail } from "../lib/enquiries/detail.ts";
import {
  assignEnquiry,
  setEnquiryPriority,
  setEnquiryStatus,
} from "../lib/enquiries/service.ts";
import { enquiryListQuerySchema } from "../lib/validation/enquiry-query.ts";
import { listTasks } from "../lib/tasks/list.ts";
import { updateTask, createTask } from "../lib/tasks/service.ts";
import {
  taskCreateSchema,
  taskListQuerySchema,
} from "../lib/validation/task.ts";
import { scheduleQuerySchema } from "../lib/validation/public.ts";
import { listPublicSchedule } from "../lib/public/schedule.ts";
import { setClassVisibility } from "../lib/classes/service.ts";
import {
  myOpenDeals,
  myTasks,
  needsAttention,
  upcomingClasses,
} from "../lib/home/service.ts";
import { paymentSummary, receivedByDay } from "../lib/sales/payments/list.ts";

after(closeDb);

const admin: Viewer = { id: SEED_USERS.admin, role: "super_admin" };

const peopleQ = (o: Record<string, unknown>) =>
  peopleListQuerySchema.parse({ limit: 100, ...o });
const classQ = (o: Record<string, unknown> = {}) =>
  classListQuerySchema.parse({ limit: 100, ...o });
const enrolQ = (o: Record<string, unknown>) =>
  enrolmentListQuerySchema.parse({ limit: 100, ...o });
const dealQ = (o: Record<string, unknown> = {}) =>
  dealListQuerySchema.parse({ pipeline: "individual", limit: 100, ...o });

const personVersion = async (id: string) => {
  const d = await getPersonDetail(id, admin);
  assert.equal(d.kind, "ok");
  return d.kind === "ok" ? d.detail.person.version : 0;
};
const classVersion = async (id: string) =>
  ((await getClass(id, admin)) as { version: number }).version;

// ---------------------------------------------------------------- people

it("person: a renamed person shows the new name in the list, the detail, deals, enrolments and the roster", async () => {
  const classId = await newClass();
  const personId = await newPerson("Old Propagation Name", "+60191112222");
  const enrolmentId = await enrol(classId, "confirmed", { personId });
  const [{ id: courseId }] = await db()`SELECT id FROM course LIMIT 1`;
  const [deal] = await db()`
    INSERT INTO deal (person_id, pipeline, stage, course_id, amount_myr, owner_user_id)
    VALUES (${personId}, 'individual', 'engaged', ${courseId}, 1000, ${admin.id})
    RETURNING id`;

  const r = await updatePerson(
    personId,
    { fullName: "New Propagation Name" },
    await personVersion(personId),
    admin,
  );
  assert.equal(r.kind, "updated");

  const found = await listPeople(peopleQ({ q: "New Propagation" }), admin);
  assert.ok(
    found.data.some((p) => p.id === personId),
    "list finds the new name",
  );
  const stale = await listPeople(peopleQ({ q: "Old Propagation" }), admin);
  assert.ok(
    !stale.data.some((p) => p.id === personId),
    "list no longer finds the old name",
  );

  const detail = await getPersonDetail(personId, admin);
  assert.ok(detail.kind === "ok");
  assert.equal(detail.detail.person.fullName, "New Propagation Name");

  const deals = await listDeals(dealQ({ q: undefined }), admin);
  const card = deals.data.find((d) => d.id === deal.id);
  if (card) assert.equal(card.person.fullName, "New Propagation Name");
  const dd = await getDealDetail(deal.id, admin);
  assert.ok(dd.kind === "ok");
  assert.equal(dd.deal.person.name, "New Propagation Name");

  const enrols = await listEnrolments(enrolQ({ classId }), admin);
  assert.equal(
    enrols.data.find((e) => e.id === enrolmentId)?.personName,
    "New Propagation Name",
  );
  const roster = await listRoster(classId, admin);
  assert.equal(
    roster.find((e) => e.id === enrolmentId)?.personName,
    "New Propagation Name",
  );
});

it("person: a changed phone and email are found by search under the new value only", async () => {
  const personId = await newPerson("Contact Change", "+60193334444");
  const r = await updatePerson(
    personId,
    { phone: "+60195556666", email: "contact.change@example.com" },
    await personVersion(personId),
    admin,
  );
  assert.equal(r.kind, "updated");
  const byNewPhone = await listPeople(peopleQ({ q: "0195556666" }), admin);
  assert.ok(
    byNewPhone.data.some((p) => p.id === personId),
    "new phone found",
  );
  const byOldPhone = await listPeople(peopleQ({ q: "0193334444" }), admin);
  assert.ok(!byOldPhone.data.some((p) => p.id === personId), "old phone gone");
  const byEmail = await listPeople(
    peopleQ({ q: "contact.change@example.com" }),
    admin,
  );
  assert.ok(
    byEmail.data.some((p) => p.id === personId),
    "email found",
  );
  const detail = await getPersonDetail(personId, admin);
  assert.ok(detail.kind === "ok");
  assert.equal(detail.detail.person.email, "contact.change@example.com");
});

// -------------------------------------------------------------- companies

it("company: a renamed company shows everywhere", async () => {
  const [co] = await db()`
    INSERT INTO company (legal_name) VALUES ('Old Co Propagation Sdn Bhd') RETURNING id, version::int AS version`;
  const personId = await newPerson("Co Member");
  await db()`INSERT INTO company_membership (person_id, company_id, start_date) VALUES (${personId}, ${co.id}, now())`;
  const r = await updateCompany(
    co.id,
    { legalName: "New Co Propagation Sdn Bhd", industry: "Retail" },
    co.version,
    admin,
  );
  assert.equal(r.kind, "ok");
  const list = await listCompanies(
    companyListQuerySchema.parse({ q: "New Co Propagation", limit: 100 }),
    admin,
  );
  assert.equal(
    list.data.find((c) => c.id === co.id)?.legalName,
    "New Co Propagation Sdn Bhd",
  );
  assert.equal(list.data.find((c) => c.id === co.id)?.industry, "Retail");
  const old = await listCompanies(
    companyListQuerySchema.parse({ q: "Old Co Propagation", limit: 100 }),
    admin,
  );
  assert.ok(!old.data.some((c) => c.id === co.id));
  const detail = await getCompanyDetail(co.id, admin);
  assert.ok(detail.kind === "ok");
  assert.equal(detail.detail.company.legalName, "New Co Propagation Sdn Bhd");
  const person = await getPersonDetail(personId, admin);
  assert.ok(person.kind === "ok");
  assert.equal(person.detail.person.companyName, "New Co Propagation Sdn Bhd");
});

// ------------------------------------------------------------------ deals

it("deal: amount, owner and course edits reach the card, the stage total and the detail; a stage move updates both stage counts", async () => {
  const courseA = await newCourse();
  const courseB = await newCourse();
  await db()`UPDATE course SET name_en = 'Course B Prop' WHERE id = ${courseB}`;
  const personId = await newPerson("Deal Prop");
  const [deal] = await db()`
    INSERT INTO deal (person_id, pipeline, stage, course_id, amount_myr)
    VALUES (${personId}, 'individual', 'engaged', ${courseA}, 1000)
    RETURNING id, version::int AS version`;
  const before = await listDeals(dealQ(), admin);
  const engagedBefore = before.stageTotals.find((s) => s.stage === "engaged")!;

  const r = await updateDeal(
    deal.id,
    { amountMyr: "2500.50", courseId: courseB, ownerId: SEED_USERS.weiPing },
    deal.version,
    admin,
  );
  assert.equal(r.kind, "ok");

  const after = await listDeals(dealQ(), admin);
  const card = after.data.find((d) => d.id === deal.id)!;
  assert.equal(card.amountMyr, "2500.50");
  assert.equal(card.course?.name, "Course B Prop");
  assert.equal(card.owner?.id, SEED_USERS.weiPing);
  const engagedAfter = after.stageTotals.find((s) => s.stage === "engaged")!;
  assert.equal(engagedAfter.count, engagedBefore.count);
  assert.equal(
    Number(engagedAfter.totalMyr) - Number(engagedBefore.totalMyr),
    1500.5,
    "stage total moved by the amount change",
  );
  const dd = await getDealDetail(deal.id, admin);
  assert.ok(dd.kind === "ok");
  assert.equal(dd.deal.amountMyr, "2500.50");
  const person = await getPersonDetail(personId, admin);
  assert.ok(person.kind === "ok");
  assert.equal(
    person.detail.deals?.find((d) => d.id === deal.id)?.amountMyr,
    "2500.50",
  );

  const moved = await moveDealStage(
    deal.id,
    { toStage: "qualified" } as never,
    admin,
  );
  assert.ok(["moved", "ok"].includes(moved.kind), `move: ${moved.kind}`);
  const final = await listDeals(dealQ(), admin);
  assert.equal(
    final.stageTotals.find((s) => s.stage === "engaged")!.count,
    engagedBefore.count - 1,
  );
  assert.equal(
    final.stageTotals.find((s) => s.stage === "qualified")!.count,
    before.stageTotals.find((s) => s.stage === "qualified")!.count + 1,
  );
});

// ---------------------------------------------------------- course / class

it("course: a renamed course shows on classes, enrolments and deal cards", async () => {
  const courseId = await newCourse();
  const classId = await newClass({ courseId });
  const enrolmentId = await enrol(classId, "confirmed");
  const [c] =
    await db()`SELECT version::int AS version FROM course WHERE id = ${courseId}`;
  const r = await updateCourse(
    courseId,
    { nameEn: "Renamed Course Prop" },
    c.version,
    admin,
  );
  assert.equal(r.kind, "ok");
  const list = await listClasses(classQ(), admin);
  assert.equal(
    list.data.find((x) => x.id === classId)?.courseName,
    "Renamed Course Prop",
  );
  assert.equal(
    ((await getClass(classId, admin)) as { courseName: string }).courseName,
    "Renamed Course Prop",
  );
  const enrols = await listEnrolments(enrolQ({ classId }), admin);
  assert.equal(
    enrols.data.find((e) => e.id === enrolmentId)?.courseName,
    "Renamed Course Prop",
  );
  const courses = await listCourses(courseListQuerySchema.parse({}));
  assert.ok(JSON.stringify(courses).includes("Renamed Course Prop"));
});

it("class: capacity, price, venue, city, date and code edits reach the list, the detail, enrolments and the seat counts", async () => {
  const classId = await newClass({ capacity: 10 });
  const enrolmentId = await enrol(classId, "confirmed");
  await enrol(classId, "confirmed");
  const r = await updateClass(
    classId,
    {
      capacity: 4,
      priceMyr: "999.00",
      venueName: "New Venue Prop",
      city: "Penang",
      startDate: "2031-03-04",
      endDate: "2031-03-05",
      code: "PROP-NEW-CODE",
    },
    await classVersion(classId),
    "skip",
    admin,
  );
  assert.equal(r.kind, "ok", JSON.stringify(r));
  const row = (await listClasses(classQ(), admin)).data.find(
    (c) => c.id === classId,
  )!;
  assert.equal(row.capacity, 4);
  assert.equal(row.venueName, "New Venue Prop");
  assert.equal(row.city, "Penang");
  assert.equal(row.startDate, "2031-03-04");
  assert.equal(row.endDate, "2031-03-05");
  assert.equal(row.code, "PROP-NEW-CODE");
  assert.equal(row.confirmedCount, 2);
  assert.equal(row.seatsAvailable, 2, "seats left follow the new capacity");
  const detail = (await getClass(classId, admin)) as Record<string, unknown>;
  assert.equal(detail.capacity, 4);
  assert.equal(String(detail.priceMyr), "999.00");
  const enrols = await listEnrolments(enrolQ({ classId }), admin);
  const e = enrols.data.find((x) => x.id === enrolmentId)!;
  assert.equal(e.classCode, "PROP-NEW-CODE");
  assert.equal(e.classStartDate, "2031-03-04");
});

// ---------------------------------------------------------------- enrolments

it("enrolment: a status change moves the seat counts, the roster row and the seat flag together", async () => {
  const classId = await newClass({ capacity: 3 });
  const id = await enrol(classId, "payment_pending");
  const row = async () =>
    (await listClasses(classQ(), admin)).data.find((c) => c.id === classId)!;
  const before = await row();
  assert.equal(before.pendingCount, 1);
  assert.equal(before.soldCount, 0);

  const [{ version: v1 }] =
    await db()`SELECT version::int AS version FROM enrolment WHERE id = ${id}`;
  const r = await changeEnrolmentStatus(
    id,
    { toStatus: "confirmed" },
    v1,
    admin,
  );
  assert.equal(r.kind, "ok");
  const confirmed = await row();
  assert.equal(confirmed.confirmedCount, 1);
  assert.equal(confirmed.seatsAvailable, 2);
  const rosterRow = (await listRoster(classId, admin)).find(
    (x) => x.id === id,
  )!;
  assert.equal(rosterRow.status, "confirmed");
  assert.equal(rosterRow.holdsSeat, true);
  const listed = (await listEnrolments(enrolQ({ classId }), admin)).data.find(
    (x) => x.id === id,
  )!;
  assert.equal(listed.status, "confirmed");

  const [{ version: v2 }] =
    await db()`SELECT version::int AS version FROM enrolment WHERE id = ${id}`;
  const c = await changeEnrolmentStatus(
    id,
    { toStatus: "cancelled" },
    v2,
    admin,
  );
  assert.equal(c.kind, "ok");
  const cancelled = await row();
  assert.equal(cancelled.confirmedCount, 0);
  assert.equal(cancelled.seatsAvailable, 3, "a cancelled seat is free again");
  const rr = (await listRoster(classId, admin)).find((x) => x.id === id);
  assert.ok(!rr || rr.holdsSeat === false);
});

it("enrolment: a remark edit shows on the roster", async () => {
  const classId = await newClass();
  const id = await enrol(classId, "confirmed");
  const [{ version }] =
    await db()`SELECT version::int AS version FROM enrolment WHERE id = ${id}`;
  const r = await setRemark(id, "Paid by company, invoice 42", version, admin);
  assert.equal(r.kind, "ok");
  assert.equal(
    (await listRoster(classId, admin)).find((x) => x.id === id)?.remark,
    "Paid by company, invoice 42",
  );
});

// ---------------------------------------------------------------- payments

it("payment: a recorded payment turns the enrolment to paid on the list and the roster; a refund turns it back", async () => {
  const classId = await newClass();
  const id = await enrol(classId, "payment_pending", { pricePaid: "1800.00" });
  const read = async () => ({
    list: (await listEnrolments(enrolQ({ classId }), admin)).data.find(
      (e) => e.id === id,
    )!.paymentStatus,
    roster: (await listRoster(classId, admin)).find((e) => e.id === id)!
      .paymentStatus,
  });
  const before = await read();
  assert.notEqual(before.list, "paid");
  assert.equal(before.list, before.roster, "list and roster agree before");
  const paymentId = await pay(id, { amount: "1800.00" });
  const paid = await read();
  assert.equal(paid.list, "paid");
  assert.equal(paid.roster, "paid");
  await db()`UPDATE payment SET status = 'refunded', refunded_amount_myr = amount_myr, refunded_at = now() WHERE id = ${paymentId}`;
  const refunded = await read();
  assert.notEqual(
    refunded.list,
    "paid",
    "a fully refunded payment is not paid",
  );
  assert.equal(
    refunded.list,
    refunded.roster,
    "list and roster agree after the refund",
  );
});

// ---------------------------------------------------------------- enquiries

it("enquiry: assign, status and priority changes reach the queue row, the detail and the history", async () => {
  const personId = await newPerson("Enquiry Prop", "+60197778888");
  const [e] = await db()`
    INSERT INTO enquiry (person_id, channel, status, first_message_at)
    VALUES (${personId}, 'whatsapp', 'open', now()) RETURNING id`;
  const ver = async () =>
    Number(
      (await db()`SELECT version FROM enquiry WHERE id = ${e.id}`)[0].version,
    );
  const row = async () =>
    (
      await listEnquiries(enquiryListQuerySchema.parse({ limit: 100 }), admin)
    ).data.find((r) => r.id === e.id)!;

  assert.equal(
    (await assignEnquiry(e.id, SEED_USERS.weiPing, await ver(), admin)).kind,
    "ok",
  );
  assert.equal((await row()).assignedUserId, SEED_USERS.weiPing);
  assert.ok((await row()).assigneeName, "assignee name shows");
  const firstAssign = (await enquiryDetail(admin, e.id))!.events.filter(
    (ev) => ev.kind === "assigned",
  );
  const last = firstAssign[firstAssign.length - 1];
  assert.equal(
    last.toName,
    (await row()).assigneeName,
    "history names the new owner",
  );

  assert.equal(
    (await setEnquiryStatus(e.id, "waiting_customer", await ver(), admin)).kind,
    "ok",
  );
  assert.equal((await row()).status, "waiting_customer");

  assert.equal(
    (await setEnquiryPriority(e.id, "high", await ver(), admin)).kind,
    "ok",
  );
  assert.equal((await row()).priority, "high");

  const detail = await enquiryDetail(admin, e.id);
  assert.ok(detail);
  assert.equal(detail.row.priority, "high");
  assert.equal(detail.row.status, "waiting_customer");
  assert.equal(detail.row.assignedUserId, SEED_USERS.weiPing);
  const kinds = detail.events.map((x) => x.kind);
  assert.ok(kinds.includes("assigned"), "history has the assignment");
  assert.ok(kinds.includes("status"), "history has the status change");
  assert.ok(
    detail.events.some((x) => /priority/i.test(String(x.note ?? ""))),
    "history has the priority change",
  );
});

// -------------------------------------------------------------------- tasks

it("task: an edit and a completion show on the task list", async () => {
  const personId = await newPerson("Task Prop");
  const created = await createTask(
    taskCreateSchema.parse({ type: "call", title: "Call first", personId }),
    admin,
  );
  assert.equal(created.kind, "ok");
  if (created.kind !== "ok") return;
  const id = created.task.id;
  const find = async (mine = false) =>
    (
      await listTasks(
        taskListQuerySchema.parse({ mine: String(mine), limit: 100 }),
        admin,
      )
    ).data.find((t) => t.id === id);
  const v = async () =>
    Number((await db()`SELECT version FROM task WHERE id = ${id}`)[0].version);

  const edited = await updateTask(
    id,
    { action: "edit", title: "Call second", notes: "n1" } as never,
    await v(),
    admin,
  );
  assert.equal(edited.kind, "ok");
  const row = await find();
  assert.equal(row?.title, "Call second");
  assert.equal(row?.notes, "n1");

  const done = await updateTask(id, { action: "complete" }, await v(), admin);
  assert.equal(done.kind, "ok");
  const after = await find();
  assert.ok(
    !after || after.isDone,
    "completed task is gone from the open list or marked done",
  );
});

// ------------------------------------------------------------- public pages

it("class: hiding a class takes it off the public schedule; showing it puts it back with the new venue", async () => {
  const classId = await newClass({ status: "open" });
  const inSchedule = async () =>
    (
      await listPublicSchedule(scheduleQuerySchema.parse({}), null)
    ).classes.some((c) => c.id === classId);
  assert.equal(await inSchedule(), true, "public class is listed");
  const v1 = await classVersion(classId);
  const hidden = await setClassVisibility(classId, false, v1, admin);
  assert.equal(hidden.kind, "ok", JSON.stringify(hidden));
  assert.equal(await inSchedule(), false, "hidden class is not listed");
  const shown = await setClassVisibility(
    classId,
    true,
    await classVersion(classId),
    admin,
  );
  assert.equal(shown.kind, "ok", JSON.stringify(shown));
  assert.equal(await inSchedule(), true);
});

// ---------------------------------------------- totals against the tables

// Independent recounts straight from the tables, never through the service
// that builds the screen number.
it("totals: every class's seat numbers equal a recount of its enrolments", async () => {
  // A mix of every status, one expired and one live reservation, so the
  // counts have something to disagree about.
  const classId = await newClass({ capacity: 6 });
  for (const status of [
    "confirmed",
    "completed",
    "payment_pending",
    "cancelled",
    "no_show",
    "waitlisted",
  ])
    await enrol(classId, status);
  await enrol(classId, "reserved", { reservedOffset: "2 hours" });
  await enrol(classId, "reserved", { reservedOffset: "-2 hours" });
  const classes = (await listClasses(classQ(), admin)).data;
  assert.ok(classes.length > 0);
  for (const c of classes) {
    const [r] = await db()`
      SELECT
        count(*) FILTER (WHERE status IN ('confirmed','onboarded','attended','completed'))::int AS sold,
        count(*) FILTER (WHERE status IN ('payment_pending','confirmed','onboarded','attended','completed')
                         OR (status = 'reserved' AND seat_reserved_until > now()))::int AS taken,
        count(*) FILTER (WHERE status = 'reserved' AND seat_reserved_until > now())::int AS reserved
      FROM enrolment WHERE class_id = ${c.id}`;
    assert.equal(c.soldCount, r.sold, `${c.code} sold`);
    assert.equal(
      c.confirmedCount + c.reservedCount,
      r.taken,
      `${c.code} seats taken`,
    );
    assert.equal(c.reservedCount, r.reserved, `${c.code} reserved`);
    assert.equal(
      c.soldCount + c.hrdcCount + c.pendingCount,
      r.taken,
      `${c.code} bar parts add up`,
    );
    assert.equal(
      c.seatsAvailable,
      Math.max(0, c.capacity - r.taken),
      `${c.code} seats left`,
    );
  }
});

it("totals: deal stage counts and amounts equal a recount, for both pipelines", async () => {
  for (const pipeline of ["individual", "corporate"] as const) {
    const res = await listDeals(dealQ({ pipeline }), admin);
    const rows = await db()`
      SELECT stage, count(*)::int AS n, coalesce(sum(amount_myr), 0)::numeric(14,2)::text AS total
      FROM deal WHERE pipeline = ${pipeline} AND deleted_at IS NULL GROUP BY stage`;
    for (const t of res.stageTotals) {
      const r = rows.find((x) => x.stage === t.stage);
      assert.equal(t.count, r?.n ?? 0, `${pipeline}/${t.stage} count`);
      assert.equal(
        t.totalMyr,
        r?.total ?? "0.00",
        `${pipeline}/${t.stage} amount`,
      );
    }
    assert.equal(
      res.page.total,
      rows.reduce((a, r) => a + r.n, 0),
      `${pipeline} total`,
    );
  }
});

it("totals: the people list total counts live people only", async () => {
  const [r] = await db()`
    SELECT count(*)::int AS n FROM person
    WHERE deleted_at IS NULL AND merged_into_id IS NULL AND erased_at IS NULL`;
  const list = await listPeople(peopleQ({ limit: 1 }), admin);
  assert.equal(list.page.total, r.n);
});

it("totals: a person's detail lists exactly their enrolments, and the class list and roster agree on head count", async () => {
  const people = await db()`
    SELECT p.id, (SELECT count(*)::int FROM enrolment e WHERE e.person_id = p.id) AS n
    FROM person p WHERE p.deleted_at IS NULL AND p.merged_into_id IS NULL
      AND EXISTS (SELECT 1 FROM enrolment e WHERE e.person_id = p.id) LIMIT 15`;
  for (const p of people) {
    const d = await getPersonDetail(p.id, admin);
    assert.ok(d.kind === "ok");
    assert.equal(d.detail.enrolments?.length, p.n, `person ${p.id} enrolments`);
  }
  const classes = (await listClasses(classQ(), admin)).data.slice(0, 15);
  for (const c of classes) {
    const roster = await listRoster(c.id, admin);
    const [r] =
      await db()`SELECT count(*)::int AS n FROM enrolment WHERE class_id = ${c.id}`;
    assert.equal(roster.length, r.n, `${c.code} roster rows`);
    const listed = await listEnrolments(enrolQ({ classId: c.id }), admin);
    assert.equal(listed.page.total, r.n, `${c.code} enrolment list total`);
  }
});

// ------------------------------------------------- dashboard and payments

it("dashboard: open deals per stage equal a recount of the viewer's own open deals", async () => {
  const owner = await newUser("super_admin");
  const personId = await newPerson("Dash Deal Person", "+60192223333");
  const [{ id: courseId }] = await db()`SELECT id FROM course LIMIT 1`;
  const [{ id: lostReasonId }] = await db()`SELECT id FROM lost_reason LIMIT 1`;
  for (const [stage, amount] of [
    ["new", 100],
    ["new", 250.5],
    ["engaged", 400],
    ["won", 999],
    ["lost", 555],
  ] as const)
    await db()`
      INSERT INTO deal (person_id, pipeline, stage, course_id, amount_myr, owner_user_id, won_at, lost_at, lost_reason_id)
      VALUES (${personId}, 'individual', ${stage}, ${courseId}, ${amount}, ${owner.id},
              ${stage === "won" ? new Date() : null},
              ${stage === "lost" ? new Date() : null},
              ${stage === "lost" ? lostReasonId : null})`;
  const totals = await myOpenDeals(owner);
  for (const pipe of totals) {
    const rows = await db()`
      SELECT stage, count(*)::int AS n, coalesce(sum(amount_myr), 0)::numeric(12,2)::text AS total
      FROM deal
      WHERE pipeline = ${pipe.pipeline} AND owner_user_id = ${owner.id}
        AND stage NOT IN ('won', 'lost') AND deleted_at IS NULL
      GROUP BY stage`;
    assert.equal(
      pipe.openCount,
      rows.reduce((n, r) => n + r.n, 0),
      `${pipe.pipeline} open count`,
    );
    for (const st of pipe.stages) {
      const r = rows.find((x) => x.stage === st.stage);
      assert.equal(st.count, r?.n ?? 0, `${pipe.pipeline}/${st.stage} count`);
      assert.equal(
        Number(st.totalMyr),
        Number(r?.total ?? 0),
        `${pipe.pipeline}/${st.stage} amount`,
      );
    }
  }
  const ind = totals.find((t) => t.pipeline === "individual")!;
  assert.equal(ind.openCount, 3, "won and lost are not open");
  assert.equal(Number(ind.openTotalMyr), 750.5);
});

it("dashboard: upcoming classes show the same seat numbers as the class list", async () => {
  const classId = await newClass({ capacity: 10 });
  for (const status of ["confirmed", "payment_pending", "completed"])
    await enrol(classId, status);
  await enrol(classId, "reserved", { reservedOffset: "-2 hours" });
  const home = await upcomingClasses(admin);
  const list = (await listClasses(classQ(), admin)).data;
  assert.ok(home.length > 0);
  for (const h of home) {
    const c = list.find((x) => x.id === h.id);
    if (!c) continue;
    assert.equal(h.sold, c.soldCount, `${h.code} sold`);
    assert.equal(h.pending, c.pendingCount, `${h.code} pending`);
    assert.equal(h.hrdc, c.hrdcCount, `${h.code} hrdc`);
    assert.equal(h.capacity, c.capacity, `${h.code} capacity`);
  }
});

it("dashboard: needs-attention counts equal a recount", async () => {
  const na = await needsAttention(admin);
  const [r] = await db()`
    SELECT
      (SELECT count(*)::int FROM person
        WHERE needs_review AND deleted_at IS NULL AND merged_into_id IS NULL) AS review,
      (SELECT count(*)::int FROM payment
        WHERE match_status = 'unmatched'
          AND status IN ('succeeded', 'partially_refunded')) AS unmatched`;
  assert.equal(na.needsReview, r.review);
  assert.equal(na.unmatchedPayments?.count, r.unmatched);
});

it("dashboard: the task panel counts every overdue task, not just the eleven it reads", async () => {
  const u = await newUser("super_admin");
  for (let i = 0; i < 30; i++)
    await db()`
      INSERT INTO task (type, title, assigned_user_id, due_at, created_by)
      VALUES ('other', ${"Overdue " + i}, ${u.id}, now() - interval '2 days', ${u.id})`;
  for (let i = 0; i < 3; i++)
    await db()`
      INSERT INTO task (type, title, assigned_user_id, due_at, created_by)
      VALUES ('other', ${"Done " + i}, ${u.id}, now() - interval '2 days', ${u.id})`;
  await db()`UPDATE task SET done_at = now(), done_by = ${u.id}
             WHERE assigned_user_id = ${u.id} AND title LIKE 'Done %'`;
  const t = await myTasks(u);
  assert.equal(t.tasks.length, 10);
  assert.equal(t.overdueCount, 30, "all 30 overdue tasks are counted");
  assert.equal(t.moreCount, 20, "20 more beyond the ten shown");
});

it("payments: the month tile, the weekly trend and the list agree with a recount", async () => {
  const before = await paymentSummary(admin);
  const p1 = await pay(await enrol(await newClass(), "confirmed"), {
    amount: "500.00",
  });
  await pay(await enrol(await newClass(), "confirmed"), { amount: "300.25" });
  await db()`UPDATE payment SET refunded_amount_myr = 100, status = 'partially_refunded',
             refunded_at = now() WHERE id = ${p1}`;
  const after = await paymentSummary(admin);
  assert.equal(after.receivedThisMonthCount, before.receivedThisMonthCount + 2);
  assert.equal(
    Number(after.receivedThisMonthMyr) - Number(before.receivedThisMonthMyr),
    800.25,
  );
  assert.equal(after.refundedThisMonthCount, before.refundedThisMonthCount + 1);
  const [r] = await db()`
    SELECT coalesce(sum(amount_myr), 0)::numeric(12,2)::text AS total, count(*)::int AS n
    FROM payment p LEFT JOIN enrolment e ON e.id = p.enrolment_id
    LEFT JOIN class c ON c.id = e.class_id
    WHERE p.status IN ('succeeded','refunded','partially_refunded')
      AND coalesce(c.code, '') NOT LIKE 'TEST-%'
      AND date_trunc('month', coalesce(p.paid_at, p.created_at) AT TIME ZONE 'Asia/Kuala_Lumpur')
          = date_trunc('month', now() AT TIME ZONE 'Asia/Kuala_Lumpur')`;
  assert.equal(after.receivedThisMonthMyr, r.total);
  assert.equal(after.receivedThisMonthCount, r.n);
  const week = await receivedByDay(admin, 7);
  assert.equal(week.length, 7);
  const today = week[6];
  assert.ok(
    today.count >= 2 && today.myr >= 800.25,
    "today's trend bar has them",
  );
});
