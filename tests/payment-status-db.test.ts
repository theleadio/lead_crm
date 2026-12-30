// The Payment column on the enrolments list and the class roster (22 Dec
// 2026): a real payment, a covered seat, the sign-up sheet label, or unpaid.
import { after } from "node:test";
import assert from "node:assert/strict";
import { listEnrolments } from "../lib/enrolments/list.ts";
import { listRoster } from "../lib/classes/roster.ts";
import { getEnrolment } from "../lib/enrolments/service.ts";
import { noPriceLabel } from "../lib/enrolments/payment-status-label.ts";
import { closeDb, db } from "../lib/sql.ts";
import { enrolmentListQuerySchema } from "../lib/validation/enrolment-query.ts";
import { enrol, it, newClass, newPerson, newUser } from "./seed.ts";

after(closeDb);

it("shows paid, sheet label and not paid yet, on the list and the roster", async () => {
  const viewer = await newUser();
  const classId = await newClass({ capacity: 10 });
  const paid = await enrol(classId, "confirmed", {
    personId: await newPerson("Paid Person", "+60120000001"),
  });
  await db()`
    INSERT INTO payment (enrolment_id, method, status, amount_myr, paid_at, notes)
    VALUES (${paid}, 'stripe_card', 'succeeded', 100, now(), 'test')`;
  const sheet = await enrol(classId, "confirmed", {
    personId: await newPerson("Sheet Person", "+60120000002"),
  });
  await db()`UPDATE enrolment SET sheet_payment = 'hrdc_approved' WHERE id = ${sheet}`;
  const unpaid = await enrol(classId, "payment_pending", {
    personId: await newPerson("Unpaid Person", "+60120000003"),
  });

  const list = await listEnrolments(
    enrolmentListQuerySchema.parse({ classId }),
    viewer,
  );
  const byId = (rows: { id: string; paymentStatus: string | null }[]) =>
    Object.fromEntries(rows.map((r) => [r.id, r.paymentStatus]));
  assert.deepEqual(byId(list.data), {
    [paid]: "paid",
    [sheet]: "sheet_hrdc_approved",
    [unpaid]: "unpaid",
  });
  assert.deepEqual(byId(await listRoster(classId, viewer)), byId(list.data));
  // "Paid by HRDC" is paid: the needs-action list (reserved / payment pending) leaves it out.
  await db()`UPDATE enrolment SET status = 'payment_pending' WHERE id = ${sheet}`;
  const action = await listEnrolments(
    enrolmentListQuerySchema.parse({ classId, needsAction: "true" }),
    viewer,
  );
  assert.deepEqual(
    action.data.map((r) => r.id),
    [unpaid],
  );
});

it("a companion seat reads covered when the buyer's seat is paid", async () => {
  const viewer = await newUser();
  const classId = await newClass({ capacity: 10 });
  const buyerPerson = await newPerson("Buyer Person", "+60120000011");
  const buyer = await enrol(classId, "confirmed", { personId: buyerPerson });
  await db()`
    INSERT INTO payment (enrolment_id, method, status, amount_myr, paid_at, notes)
    VALUES (${buyer}, 'stripe_card', 'succeeded', 380, now(), 'test')`;
  const guest = await enrol(classId, "confirmed", {
    personId: await newPerson("Guest Person", "+60120000012"),
  });
  await db()`UPDATE enrolment SET booker_person_id = ${buyerPerson} WHERE id = ${guest}`;
  const rows = await listRoster(classId, viewer);
  assert.equal(rows.find((r) => r.id === guest)?.paymentStatus, "covered");
});

it("sales viewers get no payment status", async () => {
  const sales = await newUser("sales");
  const classId = await newClass({ capacity: 10 });
  await enrol(classId, "confirmed", {
    personId: await newPerson("Anyone", "+60120000021"),
  });
  const rows = await listRoster(classId, sales);
  assert.equal(rows[0].paymentStatus, null);
});

it("refresher, free and HRDC seats say so instead of Not paid yet, and a real payment still wins", async () => {
  const viewer = await newUser();
  const classId = await newClass({ capacity: 10 });
  const seat = async (name: string, phone: string, funding: string) => {
    const id = await enrol(classId, "confirmed", {
      personId: await newPerson(name, phone),
    });
    await db()`UPDATE enrolment SET funding_type = ${funding} WHERE id = ${id}`;
    return id;
  };
  const refresher = await seat("Refresher Person", "+60120000021", "refresher");
  const free = await seat("Free Person", "+60120000022", "internal");
  const hrdc = await seat("Hrdc Person", "+60120000023", "hrdc");
  const self = await seat("Self Person", "+60120000024", "self_funded");
  const paidRefresher = await seat(
    "Paid Refresher",
    "+60120000025",
    "refresher",
  );
  await db()`
    INSERT INTO payment (enrolment_id, method, status, amount_myr, paid_at, notes)
    VALUES (${paidRefresher}, 'stripe_card', 'succeeded', 300, now(), 'test')`;
  const rows = await listRoster(classId, viewer);
  const by = (id: string) => rows.find((r) => r.id === id)?.paymentStatus;
  assert.equal(by(refresher), "refresher");
  assert.equal(by(free), "free");
  assert.equal(by(hrdc), "hrdc");
  assert.equal(by(self), "unpaid");
  assert.equal(by(paidRefresher), "paid");
});

it("a seat with no price reads by its funding on the person page", async () => {
  assert.equal(noPriceLabel("refresher"), "Refresher");
  assert.equal(noPriceLabel("guest"), "Free");
  assert.equal(noPriceLabel("hrdc"), "HRDC, status not on file");
  assert.equal(
    noPriceLabel("hrdc", "hrdc_quoted", "2026-01-01"),
    "HRDC pending, not paid yet",
  );
  assert.equal(noPriceLabel("self_funded"), "Not paid yet");
  assert.equal(noPriceLabel(null), "Not paid yet");
});

it("a past class with nothing found reads Payment not found, finance to check", async () => {
  const viewer = await newUser();
  const past = await newClass({ capacity: 10, startOffsetDays: -5 });
  const a = await enrol(past, "completed", {
    personId: await newPerson("Past Unfound", "+60120000041"),
  });
  const b = await enrol(past, "completed", {
    personId: await newPerson("Past Sheet Paid", "+60120000042"),
  });
  await db()`UPDATE enrolment SET sheet_payment = 'paid' WHERE id = ${b}`;
  const c = await enrol(past, "completed", {
    personId: await newPerson("Past Guest", "+60120000043"),
  });
  await db()`UPDATE enrolment SET funding_type = 'guest' WHERE id = ${c}`;
  const rows = await listRoster(past, viewer);
  const by = (id: string) => rows.find((r) => r.id === id)?.paymentStatus;
  assert.equal(by(a), "not_found");
  assert.equal(by(b), "sheet_paid");
  assert.equal(by(c), "free");
});

it("noPriceLabel follows the same order: sheet, funding, past class, not paid yet", async () => {
  const today = "2026-12-24";
  assert.equal(
    noPriceLabel("self_funded", "paid", "2026-01-01", undefined, today),
    "Paid",
  );
  assert.equal(
    noPriceLabel(
      "self_funded",
      "hrdc_approved",
      "2026-01-01",
      undefined,
      today,
    ),
    "Paid by HRDC",
  );
  assert.equal(
    noPriceLabel("guest", null, "2026-01-01", undefined, today),
    "Free",
  );
  assert.equal(
    noPriceLabel("self_funded", null, "2026-12-23", undefined, today),
    "Payment not found, finance to check",
  );
  assert.equal(
    noPriceLabel("self_funded", null, "2026-12-24", undefined, today),
    "Not paid yet",
  );
  assert.equal(
    noPriceLabel("self_funded", null, "2027-01-09", undefined, today),
    "Not paid yet",
  );
  assert.equal(
    noPriceLabel("self_funded", null, "2026-11-18", { freeClass: true }, today),
    "Free class",
  );
  assert.equal(
    noPriceLabel("self_funded", null, "2026-12-14", { otherCopy: true }, today),
    "Counted in the other copy of this class",
  );
});

it("a free class (price 0) reads Free class; a blank price never does; a duplicate copy reads Counted in the other copy", async () => {
  const viewer = await newUser();
  const freeCls = await newClass({ capacity: 5, startOffsetDays: -9 });
  await db()`UPDATE class SET price_myr = 0 WHERE id = ${freeCls}`;
  const blankCls = await newClass({ capacity: 5, startOffsetDays: -9 });
  const free = await enrol(freeCls, "completed", {
    personId: await newPerson("Free Class Seat", "+60120000061"),
  });
  const blank = await enrol(blankCls, "completed", {
    personId: await newPerson("Blank Price Seat", "+60120000062"),
  });
  // A duplicate copy: same person, same day, other class; the real seat is paid.
  const dupA = await newClass({ capacity: 5, startOffsetDays: -4 });
  const dupB = await newClass({ capacity: 5, startOffsetDays: -4 });
  const same = await newPerson("Same Person", "+60120000063");
  const seatA = await enrol(dupA, "completed", { personId: same });
  const seatB = await enrol(dupB, "completed", { personId: same });
  await db()`
    INSERT INTO payment (enrolment_id, method, status, amount_myr, paid_at, notes)
    VALUES (${seatA}, 'stripe_card', 'succeeded', 100, now(), 'test')`;
  // Same person and day, but nothing on the other seat: still not found.
  const lonelyA = await newClass({ capacity: 5, startOffsetDays: -3 });
  const lonelyB = await newClass({ capacity: 5, startOffsetDays: -3 });
  const lone = await newPerson("Lonely Person", "+60120000064");
  const l1 = await enrol(lonelyA, "completed", { personId: lone });
  await enrol(lonelyB, "completed", { personId: lone });
  const by = async (cls: string, id: string) =>
    (await listRoster(cls, viewer)).find((r) => r.id === id)?.paymentStatus;
  assert.equal(await by(freeCls, free), "free_class");
  assert.equal(await by(blankCls, blank), "not_found");
  assert.equal(await by(dupA, seatA), "paid");
  assert.equal(await by(dupB, seatB), "other_copy");
  assert.equal(await by(lonelyA, l1), "not_found");
});

it("the new sheet words (24 Dec 2026) show on a past seat and are not revenue", async () => {
  const viewer = await newUser();
  const classId = await newClass({ capacity: 10 });
  const want: Record<string, string> = {
    refund: "Refund noted in the sheet",
    moved: "Class changed, see sheet remark",
    invoice: "Invoice sent",
    not_marked: "Not marked paid in the sheet",
    other_copy: "Counted in the other copy of this class",
  };
  const ids: Record<string, string> = {};
  let n = 20;
  for (const key of Object.keys(want)) {
    ids[key] = await enrol(classId, "confirmed", {
      personId: await newPerson(`Word ${key}`, `+601200000${n++}`),
    });
    await db()`UPDATE enrolment SET sheet_payment = ${key} WHERE id = ${ids[key]}`;
  }
  const rows = await listRoster(classId, viewer);
  for (const key of Object.keys(want))
    assert.equal(
      rows.find((r) => r.id === ids[key])?.paymentStatus,
      `sheet_${key}`,
    );
  for (const [key, label] of Object.entries(want))
    assert.equal(noPriceLabel("self_funded", key, "2026-01-01"), label);
  const [{ n: pays }] = await db()`
    SELECT count(*)::int AS n FROM payment WHERE enrolment_id = ANY(${Object.values(ids)})`;
  assert.equal(pays, 0);
  await assert.rejects(
    db()`UPDATE enrolment SET sheet_payment = 'nonsense' WHERE id = ${ids.refund}`,
  );
});

it("the single seat page reads the same word as the lists (24 Dec 2026)", async () => {
  const viewer = await newUser();
  const past = await newClass({ capacity: 10, startOffsetDays: -10 });
  const future = await newClass({ capacity: 10, startOffsetDays: 10 });
  const mk = async (classId: string, name: string, phone: string) =>
    enrol(classId, "confirmed", { personId: await newPerson(name, phone) });
  const notFound = await mk(past, "Past Nothing", "+60120000041");
  const free = await mk(past, "Past Free", "+60120000042");
  await db()`UPDATE enrolment SET funding_type = 'internal' WHERE id = ${free}`;
  const hrdc = await mk(past, "Past Hrdc", "+60120000043");
  await db()`UPDATE enrolment SET funding_type = 'hrdc', price_paid_myr = 3360 WHERE id = ${hrdc}`;
  const later = await mk(future, "Future Nothing", "+60120000044");
  const sales = await newUser("sales");
  assert.equal(
    (await getEnrolment(notFound, viewer))?.paymentStatus,
    "not_found",
  );
  assert.equal((await getEnrolment(free, viewer))?.paymentStatus, "free");
  assert.equal((await getEnrolment(hrdc, viewer))?.paymentStatus, "hrdc");
  assert.equal((await getEnrolment(later, viewer))?.paymentStatus, "unpaid");
  assert.equal((await getEnrolment(notFound, sales))?.paymentStatus, null);
});

it("a seat made by a transfer reads paid on the earlier class, not Not paid yet", async () => {
  const viewer = await newUser();
  const fromClass = await newClass({ capacity: 10 });
  const toClass = await newClass({ capacity: 10 });
  const personId = await newPerson("Moved Person", "+60120000031");
  const oldSeat = await enrol(fromClass, "confirmed", { personId });
  await db()`
    INSERT INTO payment (enrolment_id, method, status, amount_myr, paid_at, notes)
    VALUES (${oldSeat}, 'stripe_card', 'succeeded', 780, now(), 'test')`;
  const newSeat = await enrol(toClass, "confirmed", { personId });
  await db()`UPDATE enrolment SET status = 'transferred',
    transferred_to_enrolment_id = ${newSeat} WHERE id = ${oldSeat}`;
  const rows = await listRoster(toClass, viewer);
  assert.equal(
    rows.find((r) => r.id === newSeat)?.paymentStatus,
    "paid_earlier",
  );
});
