// Payments "New since your last visit" (lib/sales/payments/seen.ts) and the
// "In Stripe, not in the CRM" check (lib/sales/payments/stripe-missing.ts),
// against the database. Each test is rolled back (`it` in ./seed.ts). Stripe
// is a fake fetch: nothing leaves the machine.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import {
  classDetail,
  listPayments,
  paymentSummary,
} from "../../lib/sales/payments/list.ts";
import {
  lastSeen,
  markSeen,
  newPaymentCount,
} from "../../lib/sales/payments/seen.ts";
import {
  stripeGap,
  type StripeCharge,
} from "../../lib/sales/payments/stripe-missing.ts";
import { closeDb, db } from "../../lib/sales/sql.ts";
import { enrol, it, newClass, newUser, pay } from "./seed.ts";

after(closeDb);

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);

it("keeps each person's last visit, and never moves it backwards", async () => {
  const me = await newUser("finance");
  const other = await newUser("finance");
  assert.equal(await lastSeen(me), null);

  await markSeen(me, ago(10));
  const first = await lastSeen(me);
  assert.ok(first && Math.abs(first.getTime() - ago(10).getTime()) < 5_000);

  // An older tab reporting in later does not undo the newer visit.
  await markSeen(me, ago(60));
  assert.equal((await lastSeen(me))?.getTime(), first?.getTime());

  await markSeen(me, ago(1));
  assert.ok((await lastSeen(me))!.getTime() > first!.getTime());
  // A time in the future is clamped to now.
  await markSeen(me, new Date(Date.now() + 86_400_000));
  assert.ok((await lastSeen(me))!.getTime() <= Date.now());

  assert.equal(await lastSeen(other), null);
});

it("a role that can't see payments gets no last visit", async () => {
  const mk = await newUser("marketing");
  await markSeen(mk, ago(1));
  assert.equal(await lastSeen(mk), null);
  assert.equal(await newPaymentCount(mk), 0);
});

it("counts and lists payments recorded since the last visit, late ones flagged", async () => {
  const fin = await newUser("finance");
  const classId = await newClass();
  const before = await pay(await enrol(classId, "confirmed"), {
    amount: "100.00",
  });
  const late = await pay(await enrol(classId, "confirmed"), {
    amount: "200.00",
  });
  const fresh = await pay(await enrol(classId, "confirmed"), {
    amount: "300.00",
  });
  // `before` was recorded before the visit; `late` was paid three days ago
  // and recorded after it (a nightly link); `fresh` was paid and recorded now.
  await db()`UPDATE payment SET created_at = now() - interval '2 hours',
             paid_at = now() - interval '2 hours' WHERE id = ${before}`;
  await db()`UPDATE payment SET created_at = now() - interval '10 minutes',
             paid_at = now() - interval '3 days' WHERE id = ${late}`;
  await db()`UPDATE payment SET created_at = now() - interval '5 minutes',
             paid_at = now() - interval '5 minutes' WHERE id = ${fresh}`;

  const [{ now }] = await db()`SELECT now() AS now`;
  const visit = new Date((now as Date).getTime() - 60 * 60_000);
  await markSeen(fin, visit, now as Date);

  const base = await newPaymentCount(fin);
  const { rows } = await listPayments(fin, {
    view: "all",
    recordedAfter: visit,
  });
  const ids = rows.map((r) => r.id);
  assert.ok(ids.includes(late) && ids.includes(fresh));
  assert.ok(!ids.includes(before));
  // Newest recorded first, whatever the paid date.
  assert.ok(ids.indexOf(fresh) < ids.indexOf(late));
  assert.equal(rows.find((r) => r.id === late)?.addedLate, true);
  assert.equal(rows.find((r) => r.id === fresh)?.addedLate, false);
  assert.ok(base >= 2);

  // After the next visit nothing of these is new.
  await markSeen(fin, now as Date, now as Date);
  assert.equal(await newPaymentCount(fin), 0);
});

it("Paid this month leaves out test classes (TEST-...)", async () => {
  const fin = await newUser("finance");
  const before = await paymentSummary(fin);
  const testClass = await newClass();
  await db()`UPDATE class SET code = ${`TEST-${crypto.randomUUID()}`}
             WHERE id = ${testClass}`;
  await pay(await enrol(testClass, "confirmed"), { amount: "10.00" });
  const realClass = await newClass();
  await pay(await enrol(realClass, "confirmed"), { amount: "50.00" });
  const s = await paymentSummary(fin);
  assert.equal(
    Number(s.receivedThisMonthMyr) - Number(before.receivedThisMonthMyr),
    50,
  );
  assert.equal(s.receivedThisMonthCount - before.receivedThisMonthCount, 1);

  const { rows } = await listPayments(fin, { view: "all" });
  assert.equal(rows.find((r) => r.amountMyr === "10.00")?.isTest, true);
});

// ---- In Stripe, not in the CRM -------------------------------------------

const charge = (over: Partial<StripeCharge>): StripeCharge => ({
  id: `ch_${crypto.randomUUID().replace(/-/g, "")}`,
  created: Math.floor(Date.now() / 1000) - 600,
  amount: 78000,
  amount_refunded: 0,
  currency: "myr",
  status: "succeeded",
  paid: true,
  livemode: true,
  payment_intent: `pi_${crypto.randomUUID().replace(/-/g, "")}`,
  description: "Test product",
  receipt_email: null,
  billing_details: { email: "payer@lead.test", name: "Test Payer" },
  metadata: {},
  ...over,
});

const fakeStripe = (charges: StripeCharge[], status = 200) => {
  const calls: string[] = [];
  const fetchImpl = (async (url: URL | string) => {
    calls.push(String(url));
    return new Response(JSON.stringify({ data: charges, has_more: false }), {
      status,
    });
  }) as typeof fetch;
  return { fetchImpl, calls };
};

it("lists Stripe charges no CRM payment holds, newest first", async () => {
  const admin = await newUser("super_admin");
  const classId = await newClass();
  const inCrm = charge({});
  const linkedByNote = charge({ payment_intent: null });
  const missingOld = charge({
    created: Math.floor(Date.now() / 1000) - 7200,
    metadata: { altId: "x" },
  });
  const missingNew = charge({ amount: 24000 });
  const failed = charge({ status: "failed", paid: false });

  const p1 = await pay(await enrol(classId, "confirmed"));
  await db()`UPDATE payment SET stripe_payment_intent_id = ${inCrm.payment_intent}
             WHERE id = ${p1}`;
  const p2 = await pay(await enrol(classId, "confirmed"));
  await db()`UPDATE payment SET notes = ${`SalesProcess charge ${linkedByNote.id}`}
             WHERE id = ${p2}`;

  const { fetchImpl, calls } = fakeStripe([
    inCrm,
    linkedByNote,
    missingOld,
    missingNew,
    failed,
  ]);
  const r = await stripeGap(admin, { secretKey: "sk_test_x", fetchImpl });
  assert.ok(r && r.ok);
  assert.deepEqual(
    r.rows.map((x) => x.chargeId),
    [missingNew.id, missingOld.id],
  );
  assert.equal(r.rows[0].amount, "240.00");
  assert.equal(r.rows[1].salesProcess, true);
  assert.equal(
    r.rows[0].stripeUrl,
    `https://dashboard.stripe.com/payments/${missingNew.payment_intent}`,
  );
  assert.equal(r.checked, 5);
  // One request, for the last 7 days only.
  assert.equal(calls.length, 1);
  assert.match(calls[0], /created%5Bgte%5D=\d+/);
});

it("a charge already recorded from SalesProcess's records is not listed; a real gap still is", async () => {
  const admin = await newUser("super_admin");
  const classId = await newClass();
  const enrolId = await enrol(classId, "confirmed");
  const email = `payer-${crypto.randomUUID().slice(0, 8)}@lead.test`;
  await db()`UPDATE person SET email = ${email}
             WHERE id = (SELECT person_id FROM enrolment WHERE id = ${enrolId})`;
  const t = Math.floor(Date.now() / 1000) - 3600;
  // Recorded by hand: no payment intent, no "SalesProcess charge" note.
  const p = await pay(enrolId, { amount: "240.00", method: "stripe_card" });
  await db()`UPDATE payment SET paid_at = to_timestamp(${t + 60}) WHERE id = ${p}`;

  const same = charge({
    created: t,
    amount: 24000,
    billing_details: { email: email.toUpperCase(), name: "A" },
  });
  // One CRM payment answers one charge: a second one is still a gap.
  const twin = charge({
    created: t + 30,
    amount: 24000,
    billing_details: { email, name: "A" },
  });
  const otherPerson = charge({
    created: t,
    amount: 24000,
    billing_details: { email: "someone-else@lead.test", name: "B" },
  });
  const noEmail = charge({
    created: t,
    amount: 24000,
    billing_details: null,
    receipt_email: null,
  });
  const { fetchImpl } = fakeStripe([same, twin, otherPerson, noEmail]);
  const r = await stripeGap(admin, { secretKey: "sk_test_x", fetchImpl });
  assert.ok(r && r.ok);
  const listed = r.rows.map((x) => x.chargeId).sort();
  assert.deepEqual(listed, [twin.id, otherPerson.id, noEmail.id].sort());
});

it("Stripe check: sales see none, no key or a Stripe error says so", async () => {
  const sales = await newUser("sales");
  const { fetchImpl, calls } = fakeStripe([charge({})]);
  assert.equal(await stripeGap(sales, { secretKey: "sk", fetchImpl }), null);
  assert.equal(calls.length, 0);

  const ops = await newUser("operations");
  assert.deepEqual(await stripeGap(ops, { secretKey: null }), {
    ok: false,
    reason: "no_key",
  });
  const broken = fakeStripe([], 500);
  assert.deepEqual(
    await stripeGap(ops, { secretKey: "sk", fetchImpl: broken.fetchImpl }),
    { ok: false, reason: "stripe_error" },
  );
});

// "For" column: the class as people read it, not its code (Dr Lau, 22 Dec).
test("classDetail reads dates, language and place", () => {
  assert.equal(
    classDetail({
      start: "2027-01-16",
      end: "2027-01-16",
      language: "zh",
      mode: "in_person",
      city: "Johor Bahru",
    }),
    "16 Jan 2027 · 中文 · Johor Bahru",
  );
  assert.equal(
    classDetail({
      start: "2027-02-25",
      end: "2027-02-26",
      language: "en",
      mode: "online",
      city: "Kuala Lumpur",
    }),
    "25 – 26 Feb 2027 · English · Online",
  );
});
