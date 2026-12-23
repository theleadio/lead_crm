// SalesProcess card payments (Stripe charges without CRM metadata) and the
// CRM sign-ups they paid for (22 Dec 2026). The Checkout-session webhook never
// saw these charges. Used by the charge.succeeded webhook case and by
// scripts/stripe-charges-match.ts (the catch-up for sign-ups that appear in
// the CRM after the payment did).
//
// A charge is linked only when ALL hold: succeeded, MYR, not refunded, not
// disputed, no payment row has its payment intent; the payer's email or phone
// matches a person; the description names a class (CLASS_RULES) and that
// person has exactly one open sign-up in it that is sold, has no succeeded
// payment, and whose price equals the charge amount.
import { writeAudit } from "../../audit.ts";
import { db, withTransaction } from "../../sql.ts";

// Description of the SalesProcess product -> class code of the CRM class.
export const CLASS_RULES: [RegExp, RegExp][] = [
  [/Claude AI Mastery @ AI365 Hub \(RM680\)/, /^claude-ai-mastery-2026-12-29/],
  [/Claude AI Mastery @ AI365 Hub \(RM780\)/, /^claude-ai-mastery-2027-01-13/],
  [/9 Jan 2027/, /^claude-ai-mastery-2027-01-09/],
  [/Youth Edition\) \| 18 Dec/, /^youth-vibe-coding-bootcamp-2026-12/],
  [/AI Full-Stack Building Certification/, /full-stack/],
  [/Professional AI Engineering Certification/, /professional-ai-engineering/],
  [/AI Agentic Automation Certification/, /agentic-automation/],
  // 16 Jan 2027 Johor Bahru workshop, RM240 (RM380 for the 2-pax ticket).
  [/AI Agents 实作课\s*（新山）/, /^ai-agent-workshop-2027-01-16/],
];

export type SpCharge = {
  id: string;
  created: number;
  amount: number;
  amount_refunded: number;
  currency: string;
  status: string;
  paid: boolean;
  disputed?: boolean;
  payment_intent: string | null;
  description: string | null;
  receipt_email: string | null;
  receipt_url: string | null;
  billing_details?: { email?: string | null; phone?: string | null };
};

const digits = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "");
const SOLD = ["confirmed", "onboarded", "attended", "completed"];
// Earlier charges belong to earlier classes.
const FROM = Date.parse("2026-11-01") / 1000;

export type Verdict = {
  verdict: string;
  extra: string;
  enrolmentId?: string;
  code?: string;
};

// `claimed` (enrolment id -> charge id) stops two charges linking to one
// sign-up within a run.
export async function planCharge(
  c: SpCharge,
  claimed: Map<string, string>,
): Promise<Verdict | null> {
  const sql = db();
  if (c.status !== "succeeded" || !c.paid) return null;
  if (c.created < FROM) return null;
  const rule = CLASS_RULES.find(([d]) => d.test(c.description ?? ""));
  if (!rule) return null; // other products: out of scope
  if (c.currency.toLowerCase() !== "myr")
    return { verdict: "skip-not-myr", extra: "" };
  if (c.amount_refunded > 0 || c.disputed)
    return { verdict: "skip-refunded-or-disputed", extra: "" };
  if (c.payment_intent) {
    const [have] = await sql`
      SELECT 1 FROM payment WHERE stripe_payment_intent_id = ${c.payment_intent}`;
    if (have) return { verdict: "already-recorded", extra: "" };
  }
  const email = (c.billing_details?.email ?? c.receipt_email ?? "")
    .trim()
    .toLowerCase();
  const phone8 = digits(c.billing_details?.phone).slice(-8);
  if (!email && phone8.length !== 8)
    return { verdict: "doubtful-no-email-or-phone", extra: "" };
  const people = await sql`
    SELECT id FROM person
    WHERE (${email} <> '' AND email_norm = ${email})
       OR (${phone8.length === 8}
           AND right(regexp_replace(coalesce(phone_e164, phone, ''), '\\D', '', 'g'), 8) = ${phone8})`;
  if (people.length === 0)
    return { verdict: "doubtful-payer-not-in-crm", extra: String(rule[1]) };
  const open = (
    await sql`
      SELECT e.id, e.person_id, e.status, cl.code, cl.course_id, cl.start_date,
             coalesce(e.price_paid_myr, cl.price_myr)::text AS price,
             EXISTS (SELECT 1 FROM payment p
                     WHERE p.enrolment_id = e.id AND p.status = 'succeeded') AS paid
      FROM enrolment e JOIN class cl ON cl.id = e.class_id
      WHERE e.person_id IN ${sql(people.map((p) => p.id as string))}
        AND e.status <> 'cancelled' AND cl.start_date >= '2026-12-16'`
  ).filter((e) => rule[1].test(e.code as string));
  if (open.length === 0)
    return {
      verdict: "doubtful-no-open-signup-in-class",
      extra: String(rule[1]),
    };
  if (open.length > 1)
    return {
      verdict: "doubtful-several-signups",
      extra: open
        .map((e) => `${String(e.id).slice(0, 8)} ${e.status}`)
        .join("; "),
    };
  const e = open[0];
  const tag = `${String(e.id).slice(0, 8)} ${e.code} ${e.status}`;
  // A refresher comes back to a course the person already took (Shawn, 22
  // Dec 2026), so an older charge for that course is not this seat's money.
  // Never link: someone on the team decides.
  const [took] = await sql`
    SELECT 1 FROM enrolment x
    JOIN class xc ON xc.id = x.class_id
    WHERE x.person_id = ${e.person_id as string} AND x.id <> ${e.id as string}
      AND xc.course_id = ${e.course_id as string}
      AND xc.start_date < ${e.start_date as Date}
      AND x.status IN ('confirmed', 'onboarded', 'attended', 'completed')`;
  if (took) return { verdict: "doubtful-refresher", extra: tag };
  if (e.paid) return { verdict: "already-has-payment", extra: tag };
  if (Math.round(Number(e.price) * 100) !== c.amount)
    return {
      verdict: "doubtful-amount-differs",
      extra: `${tag} price ${e.price}`,
    };
  if (!SOLD.includes(e.status as string))
    return { verdict: "paid-but-not-confirmed-listed-only", extra: tag };
  const other = claimed.get(e.id as string);
  if (other)
    return {
      verdict: "doubtful-second-charge-for-same-signup",
      extra: `${tag} also ${other.slice(-8)}`,
    };
  claimed.set(e.id as string, c.id);
  return {
    verdict: "exact-match",
    extra: tag,
    enrolmentId: e.id as string,
    code: e.code as string,
  };
}

// Writes the payment for an exact match; returns its id, or null when a
// payment already exists (never links one charge or sign-up twice).
export async function recordCharge(
  c: SpCharge,
  enrolmentId: string,
  source: string,
): Promise<string | null> {
  return withTransaction(async () => {
    const t = db();
    const [dup] = await t`
      SELECT 1 FROM payment WHERE stripe_payment_intent_id = ${c.payment_intent}
      UNION ALL SELECT 1 FROM payment
      WHERE enrolment_id = ${enrolmentId} AND status = 'succeeded'`;
    if (dup) return null;
    const [en] = await t`
      SELECT deal_id FROM enrolment WHERE id = ${enrolmentId} FOR UPDATE`;
    const receipt =
      c.receipt_url && /^https:\/\/[a-z.]*stripe\.com\//.test(c.receipt_url)
        ? c.receipt_url
        : null;
    const amount = (c.amount / 100).toFixed(2);
    const [p] = await t`
      INSERT INTO payment (enrolment_id, deal_id, match_status, method, status,
                           amount_myr, stripe_payment_intent_id, paid_at,
                           receipt_url, notes)
      VALUES (${enrolmentId}, ${en.deal_id}, 'matched', 'stripe_card',
              'succeeded', ${amount}, ${c.payment_intent},
              ${new Date(c.created * 1000)}, ${receipt},
              ${`SalesProcess charge ${c.id}`})
      RETURNING id`;
    // The 005 trigger bumps `version`, so an open screen learns it is behind.
    await t`UPDATE enrolment SET updated_at = now() WHERE id = ${enrolmentId}`;
    await t`
      INSERT INTO event_outbox (type, aggregate_type, aggregate_id, payload)
      VALUES ('PaymentRecorded', 'payment', ${p.id},
              ${t.json({ paymentId: p.id as string, enrolmentId, method: "stripe_card", amountMyr: amount })})`;
    await writeAudit({
      userId: null,
      action: "create",
      entity: "payment",
      entityId: p.id as string,
      before: null,
      after: {
        enrolment_id: enrolmentId,
        method: "stripe_card",
        amount_myr: amount,
        source,
      },
    });
    return p.id as string;
  });
}
