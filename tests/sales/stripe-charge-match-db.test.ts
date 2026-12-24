// SalesProcess charges (22 Dec 2026): linked only on an exact match, never
// twice, and the webhook ignores charges that are not from SalesProcess.
import { after } from "node:test";
import assert from "node:assert/strict";
import {
  planCharge,
  queueCharge,
  recordCharge,
  type SpCharge,
} from "../../lib/sales/payments/charge-match.ts";
import { processStripeEvent } from "../../lib/sales/payments/stripe-webhook.ts";
import { closeDb, db } from "../../lib/sales/sql.ts";
import { enrol, it, newClass, newPerson } from "./seed.ts";

after(closeDb);

const deps = { secretKey: "sk_test_fake", fetchImpl: fetch };
let n = 0;
const uid = () => `${crypto.randomUUID().replaceAll("-", "")}${n++}`;

async function masteryClass(): Promise<string> {
  const id = await newClass({ priceMyr: "734.40" });
  await db()`
    UPDATE class SET code = ${`claude-ai-mastery-2026-12-29-en-${uid()}`},
                     start_date = '2026-12-29', end_date = '2026-12-29'
    WHERE id = ${id}`;
  return id;
}

function charge(email: string, over: Partial<SpCharge> = {}): SpCharge {
  return {
    id: `ch_${uid()}`,
    created: Math.floor(Date.parse("2026-12-05") / 1000),
    amount: 73440,
    amount_refunded: 0,
    currency: "myr",
    status: "succeeded",
    paid: true,
    payment_intent: `pi_${uid()}`,
    description: "Claude AI Mastery @ AI365 Hub (RM680)",
    receipt_email: null,
    receipt_url: null,
    billing_details: { email },
    ...over,
  } as SpCharge;
}

async function signup(email: string, status = "confirmed") {
  const personId = await newPerson("Pay Test");
  await db()`UPDATE person SET email = ${email} WHERE id = ${personId}`;
  const id = await enrol(await masteryClass(), status, {
    personId,
    pricePaid: "734.40",
  });
  return id;
}

it("an exact match is recorded once, with no status change", async () => {
  const email = `a-${uid()}@example.test`;
  const id = await signup(email);
  const c = charge(email);
  const v = await planCharge(c, new Map());
  assert.equal(v?.verdict, "exact-match");
  assert.equal(v?.enrolmentId, id);
  assert.ok(await recordCharge(c, id, "test"));
  assert.equal(await recordCharge(c, id, "test"), null);
  const rows =
    await db()`SELECT amount_myr::text AS a, status FROM payment WHERE enrolment_id = ${id}`;
  assert.deepEqual(
    rows.map((r) => [r.a, r.status]),
    [["734.40", "succeeded"]],
  );
  const [e] = await db()`SELECT status FROM enrolment WHERE id = ${id}`;
  assert.equal(e.status, "confirmed");
  assert.equal(
    (await planCharge(charge(email), new Map()))?.verdict,
    "already-has-payment",
  );
});

it("a different amount, a refund or a pending seat is not linked", async () => {
  const email = `b-${uid()}@example.test`;
  await signup(email);
  assert.equal(
    (await planCharge(charge(email, { amount: 78000 }), new Map()))?.verdict,
    "doubtful-amount-differs",
  );
  assert.equal(
    (await planCharge(charge(email, { amount_refunded: 100 }), new Map()))
      ?.verdict,
    "skip-refunded-or-disputed",
  );
  const pending = `c-${uid()}@example.test`;
  await signup(pending, "payment_pending");
  assert.equal(
    (await planCharge(charge(pending), new Map()))?.verdict,
    "paid-but-not-confirmed-listed-only",
  );
});

it("two charges never link to the same sign-up", async () => {
  const email = `d-${uid()}@example.test`;
  await signup(email);
  const claimed = new Map<string, string>();
  assert.equal(
    (await planCharge(charge(email), claimed))?.verdict,
    "exact-match",
  );
  assert.equal(
    (await planCharge(charge(email), claimed))?.verdict,
    "doubtful-second-charge-for-same-signup",
  );
});

it("the webhook ignores charges without SalesProcess metadata", async () => {
  const c = charge(`e-${uid()}@example.test`);
  const r = await processStripeEvent(
    {
      id: `evt_${uid()}`,
      type: "charge.succeeded",
      data: { object: { ...c, metadata: {} } },
    },
    deps,
  );
  assert.equal(r.kind, "ignored");
});

it("the webhook records a SalesProcess charge on an exact match", async () => {
  const email = `f-${uid()}@example.test`;
  const id = await signup(email);
  const c = charge(email);
  const r = await processStripeEvent(
    {
      id: `evt_${uid()}`,
      type: "charge.succeeded",
      data: { object: { ...c, metadata: { contactId: "x", orderId: "y" } } },
    },
    deps,
  );
  assert.equal(r.kind, "recorded");
  const [{ n: count }] =
    await db()`SELECT count(*)::int AS n FROM payment WHERE enrolment_id = ${id}`;
  assert.equal(count, 1);
});

const DAY = 86400_000;
const paidAt = (c: SpCharge) => c.created * 1000;
const recent = { created: Math.floor(Date.parse("2026-12-15") / 1000) };

it("a payment the job can't link goes to Match payment once, after a day", async () => {
  const email = `q-${uid()}@example.test`;
  const seatId = await signup(email);
  const first = charge(email, recent);
  await recordCharge(first, seatId, "test");
  // The same buyer pays again, for a second person.
  const c = charge(email, {
    created: recent.created + 300,
    billing_details: { email, name: "Buyer Name" },
  });
  const v = await planCharge(c, new Map());
  assert.equal(v?.verdict, "already-has-payment");
  assert.equal(await queueCharge(c, v!, paidAt(c) + DAY / 2), null);
  const id = await queueCharge(c, v!, paidAt(c) + DAY);
  assert.ok(id);
  const [p] = await db()`
    SELECT match_status, enrolment_id, amount_myr::text AS a, notes,
           stripe_payment_intent_id AS pi FROM payment WHERE id = ${id}`;
  assert.deepEqual(
    [p.match_status, p.enrolment_id, p.a, p.notes, p.pi],
    [
      "unmatched",
      null,
      "734.40",
      `SalesProcess charge ${c.id}`,
      c.payment_intent,
    ],
  );
  const tasks = await db()`
    SELECT type, notes, assigned_user_id FROM task WHERE payment_id = ${id} AND done_at IS NULL`;
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].type, "match_payment");
  assert.equal(tasks[0].assigned_user_id, null);
  assert.match(tasks[0].notes, /already has a payment/);
  assert.match(tasks[0].notes, /Buyer Name/);
  assert.equal(await queueCharge(c, v!, paidAt(c) + DAY), null);
  assert.equal((await planCharge(c, new Map()))?.verdict, "already-recorded");
});

it("refunded, linkable, old and already imported payments are not queued", async () => {
  const email = `r-${uid()}@example.test`;
  const later = (c: SpCharge) => paidAt(c) + DAY;
  for (const verdict of [
    "exact-match",
    "already-recorded",
    "skip-refunded-or-disputed",
    "skip-not-myr",
  ]) {
    const c = charge(email, recent);
    assert.equal(
      await queueCharge(c, { verdict, extra: "" }, later(c)),
      null,
      verdict,
    );
  }
  const v = { verdict: "doubtful-payer-not-in-crm", extra: "" };
  const old = charge(email);
  assert.equal(await queueCharge(old, v, later(old)), null);
  const noIntent = charge(email, { ...recent, payment_intent: null });
  assert.equal(await queueCharge(noIntent, v, later(noIntent)), null);
  // The SalesProcess import holds this money already, without a Stripe id.
  const c = charge(email, { created: recent.created + 7200 });
  await db()`
    INSERT INTO payment (enrolment_id, match_status, method, status, amount_myr,
                         paid_at, notes)
    VALUES (${await signup(`s-${uid()}@example.test`)}, 'matched', 'stripe_card',
            'succeeded', '734.40', ${new Date(paidAt(c) - 60_000)},
            ${`SalesProcess charge sp:${uid()}`})`;
  assert.equal(await queueCharge(c, v, later(c)), null);
});
