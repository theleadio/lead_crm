// AI365's own Stripe account, fetched into the CRM (scripts/ai365/pull.ts).
// Stripe is faked; each test is rolled back (`it` in ./seed.ts).
import { after } from "node:test";
import assert from "node:assert/strict";
import { pullAi365, type Charge } from "../../scripts/ai365/pull.ts";
import { closeDb, db } from "../../lib/sales/sql.ts";
import { enrol, it, newClass, newCourse, newUser } from "./seed.ts";
import { receivedByDay } from "../../lib/sales/payments/list.ts";
import { buildLmsMessage } from "../../lib/sales/lms/messages.ts";

after(closeDb);

const NOW = Math.floor(Date.now() / 1000);
const since = new Date((NOW - 10 * 86400) * 1000);
const uid = (p: string) => `${p}_${crypto.randomUUID().replaceAll("-", "")}`;

const DATE = "2027-03-13";

function charge(email: string, over: Partial<Charge> = {}): Charge {
  return {
    id: uid("ch"),
    created: NOW - 60,
    amount: 68000,
    amount_refunded: 0,
    currency: "myr",
    status: "succeeded",
    paid: true,
    payment_intent: uid("pi"),
    description: "Claude AI Mastery",
    receipt_email: null,
    receipt_url: "https://pay.stripe.com/receipts/x",
    payment_method_details: { type: "card" },
    billing_details: { name: "Test Payer", email, phone: null },
    metadata: {
      source: "store",
      order_id: "1001",
      class_name: courseName,
      class_date: DATE,
      class_language: "en",
      ticket_count: "1",
      ticket1_email: email,
    },
    ...over,
  };
}

// The class of the last seat made, under the name the store would use.
let courseName = "No Such Class";

const run = (charges: Charge[], apply = true) =>
  pullAi365({
    key: "rk_test_fake",
    since,
    apply,
    now: NOW,
    fetchImpl: async () => Response.json({ data: charges, has_more: false }),
  });

// One person with one reserved RM680 seat.
async function seat(status = "reserved") {
  const courseId = await newCourse();
  const name = `Claude AI Mastery ${crypto.randomUUID().slice(0, 8)}`;
  await db()`UPDATE course SET name_en = ${`${name} Certification`} WHERE id = ${courseId}`;
  const classId = await newClass({ courseId, priceMyr: "680.00" });
  await db()`
    UPDATE class SET start_date = ${DATE}, end_date = ${DATE}, language = 'en'
    WHERE id = ${classId}`;
  courseName = name;
  const enrolmentId = await enrol(classId, status);
  const email = `${crypto.randomUUID()}@lead.test`;
  await db()`
    UPDATE person SET email = ${email}
    WHERE id = (SELECT person_id FROM enrolment WHERE id = ${enrolmentId})`;
  return { enrolmentId, email, name };
}

const payments = (intent: string | null) =>
  db()`SELECT * FROM payment WHERE stripe_payment_intent_id = ${intent}`;
const statusOf = async (id: string) =>
  (await db()`SELECT status FROM enrolment WHERE id = ${id}`)[0].status;

it("records a matching charge once and confirms the seat", async () => {
  const { enrolmentId, email } = await seat();
  const c = charge(email.toUpperCase());
  assert.equal((await run([c])).matched, 1);
  assert.equal(await statusOf(enrolmentId), "confirmed");
  const [p] = await payments(c.payment_intent);
  assert.equal(p.enrolment_id, enrolmentId);
  assert.equal(p.amount_myr, "680.00");
  assert.match(p.notes, /^AI365 charge ch_/);
  assert.equal((await run([c])).alreadyRecorded, 1);
  assert.equal((await payments(c.payment_intent)).length, 1);
});

it("a preview writes nothing", async () => {
  const { enrolmentId, email } = await seat();
  const c = charge(email);
  assert.equal((await run([c], false)).matched, 1);
  assert.equal(await statusOf(enrolmentId), "reserved");
  assert.equal((await payments(c.payment_intent)).length, 0);
});

it("waits a day, then stores an unknown payer unmatched with a task", async () => {
  const fresh = charge("nobody@lead.test");
  assert.equal((await run([fresh])).waiting, 1);
  assert.equal((await payments(fresh.payment_intent)).length, 0);

  const old = charge("nobody@lead.test", { created: NOW - 2 * 86400 });
  await newUser("super_admin");
  assert.equal((await run([old])).unmatched, 1);
  const [p] = await payments(old.payment_intent);
  assert.equal(p.match_status, "unmatched");
  const [t] = await db()`
    SELECT title, notes, assigned_user_id FROM task WHERE payment_id = ${p.id}`;
  assert.ok(t.assigned_user_id, "an admin owns the task");
  assert.match(t.title, /^AI365: /);
  assert.match(t.notes, /Claude AI Mastery/);
});

it("links by class and ticket holder, whatever the amount", async () => {
  const { enrolmentId, email } = await seat();
  const c = charge(email, { amount: 24000 });
  assert.equal((await run([c])).matched, 1);
  assert.equal(await statusOf(enrolmentId), "confirmed");
});

it("does not link another date, and ignores charges not from the store", async () => {
  const { enrolmentId, email } = await seat();
  const c = charge(email, { created: NOW - 2 * 86400 });
  const other = { ...c, metadata: { ...c.metadata, class_date: "2027-04-10" } };
  const member = charge(email, { metadata: { source: "membership" } });
  const s = await run([other, member]);
  assert.equal(s.unmatched, 1);
  assert.equal(s.notStore, 1);
  assert.equal(await statusOf(enrolmentId), "reserved");
  assert.equal((await payments(member.payment_intent)).length, 0);
});

it("finds a ticket holder's seat when someone else paid, by the ticket's own class", async () => {
  const { enrolmentId, email, name } = await seat();
  const c = charge("boss@lead.test", {
    metadata: {
      source: "store",
      class_name: "Another Class",
      class_date: "2027-04-10",
      class_language: "en",
      ticket_count: "2",
      ticket1_email: "nobody@lead.test",
      ticket2_email: email,
      ticket2_class: `${name} | ${DATE} | en`,
    },
  });
  assert.equal((await run([c])).matched, 1);
  assert.equal(await statusOf(enrolmentId), "confirmed");
});

it("adds nothing when the seat already has the same hand-entered money", async () => {
  const { enrolmentId, email } = await seat("confirmed");
  const [u] = await db()`
    INSERT INTO app_user (email, full_name, role_code)
    VALUES (${`${crypto.randomUUID()}@lead.test`}, 'Staff', 'operations') RETURNING id`;
  await db()`
    INSERT INTO payment (enrolment_id, match_status, method, status, amount_myr,
                         reference_no, paid_at, recorded_by)
    VALUES (${enrolmentId}, 'matched', 'bank_transfer', 'succeeded', 680,
            'sheet', now(), ${u.id})`;
  const c = charge(email);
  assert.equal((await run([c])).alreadyTyped, 1);
  await run([c]);
  assert.equal((await payments(c.payment_intent)).length, 0);
  const tasks = await db()`
    SELECT 1 FROM task WHERE source_key = ${`ai365:${c.id}:typed`}`;
  assert.equal(tasks.length, 1);
});

it("records a later refund", async () => {
  const { email } = await seat();
  const c = charge(email);
  await run([c]);
  assert.equal((await run([{ ...c, amount_refunded: 68000 }])).refunds, 1);
  assert.equal((await payments(c.payment_intent))[0].status, "refunded");
});

it("keeps unmatched AI365 money out of the received totals", async () => {
  const viewer = await newUser("super_admin");
  const total = async () =>
    (await receivedByDay(viewer, 7)).reduce((n, d) => n + d.count, 0);
  const before = await total();
  const c = charge("nobody@lead.test", { created: NOW - 2 * 86400 });
  assert.equal((await run([c])).unmatched, 1);
  assert.equal(await total(), before);
  await db()`
    UPDATE payment SET match_status = 'matched', enrolment_id = ${(await seat()).enrolmentId}
    WHERE stripe_payment_intent_id = ${c.payment_intent}`;
  assert.equal(await total(), before + 1);
});

it("does not send an AI365 buyer to the LMS, and flags a later cancel", async () => {
  const { enrolmentId, email } = await seat();
  await run([charge(email)]);
  const sent = await buildLmsMessage("enrolment.confirmed", enrolmentId, {});
  assert.deepEqual(sent, {
    kind: "skip",
    reason: "the AI365 store gives LMS access",
  });
  const cancel = await buildLmsMessage("enrolment.cancelled", enrolmentId, {});
  assert.equal(cancel.kind, "skip");
  assert.ok(cancel.kind === "skip" && cancel.task, "Ops remove them by hand");
});

it("asks Ops to move a transferred AI365 buyer in the LMS by hand", async () => {
  const { enrolmentId, email } = await seat();
  await run([charge(email)]);
  const { enrolmentId: next } = await seat("confirmed");
  await db()`
    UPDATE enrolment SET status = 'transferred', transferred_to_enrolment_id = ${next}
    WHERE id = ${enrolmentId}`;
  const m = await buildLmsMessage("enrolment.transferred", enrolmentId, {});
  assert.equal(m.kind, "skip");
  assert.ok(m.kind === "skip" && m.task, "Ops move them by hand");
});
