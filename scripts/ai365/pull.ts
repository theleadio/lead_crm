// Payments on AI365's OWN Stripe account, fetched into the CRM (29 Dec 2026,
// no webhook). Lists AI365's charges with a read-only restricted key and
// records each one through the same code as the CRM's webhook
// (`processStripeEvent`), so the seat is confirmed, unmatched money gets a
// Match task and nothing is saved twice (unique payment intent).
//
// A charge is linked to a seat by itself only when the payer's email (else
// phone) fits exactly one person, and that person has exactly one unpaid seat,
// in a class not yet over when they paid, at exactly the amount paid. Staff may
// still type sign-ups from the sheet: when such a seat already holds a
// hand-entered payment of the same amount, nothing is added and staff get a
// task to check. Anything else is stored unmatched, after a day's wait so the
// sign-up has time to reach the CRM. Unmatched AI365 money stays out of the
// revenue totals until staff match it, since it may already be typed in.
//
// Fields read are those of the Stripe Charge object (GET /v1/charges).
import { dutySuperAdmin } from "../../lib/sales/crm/people.ts";
import { processStripeEvent } from "../../lib/sales/payments/stripe-webhook.ts";
import { db, withTransaction } from "../../lib/sales/sql.ts";

export type Charge = {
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
  payment_method_details?: { type?: string } | null;
  billing_details?: {
    name?: string | null;
    email?: string | null;
    phone?: string | null;
  };
};

export type Summary = {
  charges: number;
  matched: number;
  unmatched: number;
  alreadyTyped: number;
  alreadyRecorded: number;
  waiting: number;
  refunds: number;
  skipped: number;
  failed: { chargeId: string; message: string }[];
};

export const UNMATCHED_AFTER_SECONDS = 86400;
// A refund is picked up while its charge is this recent.
export const LOOKBACK_DAYS = 60;

export async function listCharges(
  key: string,
  sinceSeconds: number,
  fetchImpl: typeof fetch = fetch,
  maxPages = 50,
): Promise<Charge[]> {
  const out: Charge[] = [];
  let after: string | null = null;
  for (let page = 0; page < maxPages; page++) {
    const q = new URLSearchParams({
      limit: "100",
      "created[gte]": String(sinceSeconds),
    });
    if (after) q.set("starting_after", after);
    const res = await fetchImpl(`https://api.stripe.com/v1/charges?${q}`, {
      headers: { authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`Stripe charge list failed: ${res.status}`);
    const body = (await res.json()) as { data: Charge[]; has_more: boolean };
    out.push(...body.data);
    if (!body.has_more || body.data.length === 0) return out;
    after = body.data[body.data.length - 1].id;
  }
  throw new Error("Stripe charge list is longer than the page limit");
}

const contactOf = (c: Charge) => ({
  email: (c.billing_details?.email ?? c.receipt_email ?? "")
    .trim()
    .toLowerCase(),
  phone8: (c.billing_details?.phone ?? "").replace(/\D/g, "").slice(-8),
});

type Match =
  | { kind: "seat"; enrolmentId: string }
  | { kind: "typed"; enrolmentId: string; personId: string }
  | { kind: "none" };

export async function matchCharge(c: Charge): Promise<Match> {
  const sql = db();
  const { email, phone8 } = contactOf(c);
  let people = email
    ? await sql`
        SELECT id FROM person WHERE email_norm = ${email} AND deleted_at IS NULL`
    : [];
  if (people.length === 0 && phone8.length === 8)
    people = await sql`
      SELECT id FROM person
      WHERE right(regexp_replace(coalesce(phone_e164, phone, ''), '\\D', '', 'g'), 8) = ${phone8}
        AND deleted_at IS NULL`;
  if (people.length !== 1) return { kind: "none" };
  const personId = people[0].id as string;

  const seats = await sql`
    SELECT e.id,
           EXISTS (SELECT 1 FROM payment p WHERE p.enrolment_id = e.id
                     AND p.status IN ('succeeded', 'partially_refunded')) AS paid,
           EXISTS (SELECT 1 FROM payment p WHERE p.enrolment_id = e.id
                     AND p.status = 'succeeded'
                     AND p.stripe_payment_intent_id IS NULL
                     AND p.amount_myr = ${(c.amount / 100).toFixed(2)}) AS typed,
           EXISTS (SELECT 1 FROM enrolment x JOIN class xc ON xc.id = x.class_id
                     WHERE x.person_id = e.person_id AND x.id <> e.id
                       AND xc.course_id = cl.course_id
                       AND xc.start_date < cl.start_date
                       AND x.status IN ('confirmed','onboarded','attended','completed')) AS refresher,
           round(coalesce(e.price_paid_myr, cl.price_myr) * 100) = ${c.amount} AS price_fits
    FROM enrolment e JOIN class cl ON cl.id = e.class_id
    WHERE e.person_id = ${personId}
      AND e.status IN ('reserved','payment_pending','confirmed','onboarded','attended','completed')
      AND cl.end_date >= (to_timestamp(${c.created}) AT TIME ZONE 'Asia/Kuala_Lumpur')::date`;

  const typed = seats.find((s) => s.typed);
  if (typed)
    return { kind: "typed", enrolmentId: typed.id as string, personId };
  const open = seats.filter((s) => !s.paid && s.price_fits);
  return open.length === 1 && !open[0].refresher
    ? { kind: "seat", enrolmentId: open[0].id as string }
    : { kind: "none" };
}

async function record(
  c: Charge,
  enrolmentId: string | null,
  key: string,
): Promise<"matched" | "unmatched" | "duplicate"> {
  const result = await processStripeEvent(
    {
      id: `ai365:${c.id}`,
      type: "checkout.session.completed",
      created: c.created,
      data: {
        object: {
          // One row per charge: payment_stripe_session_uq holds this too.
          id: c.id,
          payment_status: "paid",
          payment_intent: c.payment_intent,
          amount_total: c.amount,
          currency: c.currency,
          metadata: enrolmentId ? { enrolment_id: enrolmentId } : {},
          customer_details: {
            name: c.billing_details?.name ?? null,
            email: contactOf(c).email || null,
          },
        },
      },
    },
    // The only lookup the recorder makes is "card or FPX, and the receipt",
    // and the listed charge already says both.
    { secretKey: key, fetchImpl: async () => Response.json({ data: [c] }) },
  );
  if (result.kind !== "recorded") return "duplicate";

  // Say on the payment and its task which Stripe account the money is in.
  const sql = db();
  await sql`
    UPDATE payment SET notes = ${`AI365 charge ${c.id}. `} || coalesce(notes, '')
    WHERE id = ${result.paymentId}`;
  const phone = c.billing_details?.phone || "no phone";
  await sql`
    UPDATE task
    SET title = 'AI365: ' || title,
        assigned_user_id = coalesce(assigned_user_id, ${await dutySuperAdmin()}),
        notes = notes || ${`\nAI365 Stripe. Paid for: ${c.description ?? "no description"}. Phone: ${phone}.`}
    WHERE payment_id = ${result.paymentId} AND type = 'match_payment'`;
  return result.matched ? "matched" : "unmatched";
}

async function typedTask(
  c: Charge,
  m: { enrolmentId: string; personId: string },
) {
  await db()`
    INSERT INTO task (type, title, person_id, enrolment_id, assigned_user_id,
                      due_at, notes, source_key)
    VALUES ('other', 'Check an AI365 payment that may already be entered',
            ${m.personId}, ${m.enrolmentId}, ${await dutySuperAdmin()}, now(),
            ${`AI365 Stripe shows RM ${(c.amount / 100).toFixed(2)} (charge ${c.id}). This seat already has a hand-entered payment of the same amount, so nothing was added. If it is different money, record it by hand.`},
            ${`ai365:${c.id}:typed`})
    ON CONFLICT (source_key) WHERE source_key IS NOT NULL DO NOTHING`;
}

// `apply: false` writes nothing and only counts. `since` is the switch-on
// time: nothing paid before it is ever recorded.
export async function pullAi365(opts: {
  key: string;
  since: Date;
  apply: boolean;
  fetchImpl?: typeof fetch;
  now?: number;
}): Promise<Summary> {
  const now = opts.now ?? Math.floor(Date.now() / 1000);
  const from = Math.max(
    Math.floor(opts.since.getTime() / 1000),
    now - LOOKBACK_DAYS * 86400,
  );
  const charges = await listCharges(opts.key, from, opts.fetchImpl);
  const s: Summary = {
    charges: charges.length,
    matched: 0,
    unmatched: 0,
    alreadyTyped: 0,
    alreadyRecorded: 0,
    waiting: 0,
    refunds: 0,
    skipped: 0,
    failed: [],
  };
  const sql = db();
  // Oldest first, so a second payment for one seat is the one left over.
  for (const c of [...charges].reverse()) {
    try {
      if (
        c.status !== "succeeded" ||
        !c.paid ||
        c.disputed ||
        !c.payment_intent ||
        c.currency.toLowerCase() !== "myr"
      ) {
        s.skipped++;
        continue;
      }
      const [have] = await sql`
        SELECT id FROM payment WHERE stripe_payment_intent_id = ${c.payment_intent}`;
      if (!have) {
        if (c.amount_refunded >= c.amount) {
          s.skipped++;
          continue;
        }
        const m = await matchCharge(c);
        if (m.kind === "typed") {
          if (opts.apply) await typedTask(c, m);
          s.alreadyTyped++;
          continue;
        }
        if (m.kind === "none" && now - c.created < UNMATCHED_AFTER_SECONDS) {
          s.waiting++;
          continue;
        }
        const id = m.kind === "seat" ? m.enrolmentId : null;
        const outcome = opts.apply
          ? // One transaction: the row is never left without its AI365 mark,
            // which keeps unmatched money out of the totals.
            await withTransaction(() => record(c, id, opts.key))
          : id
            ? "matched"
            : "unmatched";
        if (outcome === "duplicate") s.alreadyRecorded++;
        else s[outcome]++;
      } else s.alreadyRecorded++;
      if (c.amount_refunded > 0 && opts.apply) {
        const r = await processStripeEvent(
          {
            id: `ai365:${c.id}:refund:${c.amount_refunded}`,
            type: "charge.refunded",
            data: { object: c as unknown as Record<string, unknown> },
          },
          { secretKey: null },
        );
        if (r.kind === "refund_recorded") s.refunds++;
      }
    } catch (e) {
      // The message only: a database error's `detail` can hold an email.
      s.failed.push({
        chargeId: c.id,
        message: e instanceof Error ? e.message : String(e),
      });
    }
  }
  return s;
}
