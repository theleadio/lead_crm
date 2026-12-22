// SalesProcess charges (22 Dec 2026): linked only on an exact match, never
// twice, and the webhook ignores charges that are not from SalesProcess.
import { after } from "node:test";
import assert from "node:assert/strict";
import {
  planCharge,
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
