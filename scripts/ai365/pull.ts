// Payments on AI365's OWN Stripe account, fetched into the CRM (29 Dec 2026,
// no webhook). Lists AI365's charges with a read-only restricted key and
// records each one through the same code as the CRM's webhook
// (`processStripeEvent`), so the seat is confirmed, unmatched money gets a
// Match task and nothing is saved twice (unique payment intent).
//
// The CRM takes only the AI365 STORE's charges (metadata source = "store";
// memberships are on the same Stripe account). The store says on each one
// what was bought (class_name, class_date, class_language, and per ticket
// ticketN_name / _email / _phone / _class), so a charge is linked by the
// class and the ticket holder, never by price: vouchers and group orders
// don't equal the class price. One charge is one payment, put on the first
// of the order's seats that has no payment yet. When one of those seats
// already holds a hand-entered payment, nothing is added and staff get a task
// to check. Anything else is stored unmatched, after a day's wait so the seat
// has time to reach the CRM (the nightly LMS sync). Unmatched AI365 money
// stays out of the revenue totals until staff match it.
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
  // Copied from the PaymentIntent when the charge is made, and never again.
  metadata?: Record<string, string> | null;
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
  notStore: number;
  skipped: number;
  failed: { chargeId: string; message: string }[];
};

export const UNMATCHED_AFTER_SECONDS = 86400;
// A refund is picked up while its charge is this recent.
export const LOOKBACK_DAYS = 90;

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

const meta = (c: Charge, key: string) => (c.metadata?.[key] ?? "").trim();

type Contact = { email: string; phone8: string };
const contact = (email: string, phone: string): Contact => ({
  email: email.trim().toLowerCase(),
  phone8: phone.replace(/\D/g, "").slice(-8),
});
const buyerEmail = (c: Charge) =>
  meta(c, "buyer_email") || c.billing_details?.email || c.receipt_email || "";
const buyerPhone = (c: Charge) =>
  meta(c, "buyer_phone") || c.billing_details?.phone || "";

// The store's course names and the LMS's (which the CRM uses) differ only by
// "Certification" and a hyphen, so both sides are compared without them.
export const courseKey = (name: string) =>
  name
    .toLowerCase()
    .replaceAll("certification", "")
    .replace(/[^a-z0-9]+/g, "");

type ClassRef = { course: string; date: string; language: "en" | "zh" };

function classRef(
  name: string,
  date: string,
  language: string,
): ClassRef | null {
  const course = courseKey(name);
  if (!course || !/^\d{4}-\d{2}-\d{2}$/.test(date.trim())) return null;
  return {
    course,
    date: date.trim(),
    language: /^(zh|cn)/i.test(language.trim()) ? "zh" : "en",
  };
}

// The order's class, or a ticket's own: "Claude AI Mastery | 2027-01-09 | en".
const orderClass = (c: Charge) =>
  classRef(
    meta(c, "class_name"),
    meta(c, "class_date"),
    meta(c, "class_language"),
  );

// The ticket holders the store listed, each with their class. Only the first
// ticket of each class is sure to have details, and a very large order lists
// only its first tickets.
export function ticketsOf(c: Charge) {
  const out: { who: Contact; name: string; cls: ClassRef }[] = [];
  const count = Math.min(Number(meta(c, "ticket_count")) || 1, 50);
  for (let n = 1; n <= count; n++) {
    const own = meta(c, `ticket${n}_class`).split("|");
    const cls =
      own.length === 3 ? classRef(own[0], own[1], own[2]) : orderClass(c);
    const who = contact(
      meta(c, `ticket${n}_email`),
      meta(c, `ticket${n}_phone`),
    );
    if (cls && (who.email || who.phone8))
      out.push({ who, name: meta(c, `ticket${n}_name`), cls });
  }
  return out;
}

async function personIdFor({ email, phone8 }: Contact): Promise<string | null> {
  const sql = db();
  let people = email
    ? await sql`
        SELECT id FROM person WHERE email_norm = ${email} AND deleted_at IS NULL`
    : [];
  if (people.length === 0 && phone8.length === 8)
    people = await sql`
      SELECT id FROM person
      WHERE right(regexp_replace(coalesce(phone_e164, phone, ''), '\\D', '', 'g'), 8) = ${phone8}
        AND deleted_at IS NULL`;
  return people.length === 1 ? (people[0].id as string) : null;
}

type Seat = {
  id: string;
  person_id: string;
  paid: boolean;
  typed: boolean;
};

// The person's seat in that class. More than one CRM class can fit (a hidden
// duplicate), so the one they hold a seat in is the one.
async function seatFor(who: Contact, cls: ClassRef): Promise<Seat | null> {
  const personId = await personIdFor(who);
  if (!personId) return null;
  const seats = await db()<Seat[]>`
    SELECT e.id, e.person_id,
           EXISTS (SELECT 1 FROM payment p WHERE p.enrolment_id = e.id
                     AND p.status IN ('succeeded', 'partially_refunded')) AS paid,
           EXISTS (SELECT 1 FROM payment p WHERE p.enrolment_id = e.id
                     AND p.status = 'succeeded'
                     AND p.stripe_payment_intent_id IS NULL) AS typed
    FROM enrolment e
    JOIN class cl ON cl.id = e.class_id
    JOIN course co ON co.id = cl.course_id
    WHERE e.person_id = ${personId}
      AND e.status IN ('reserved','payment_pending','confirmed','onboarded','attended','completed','no_show')
      AND cl.start_date = ${cls.date}
      AND cl.language = ${cls.language}
      AND regexp_replace(replace(lower(co.name_en), 'certification', ''), '[^a-z0-9]+', '', 'g') = ${cls.course}
    ORDER BY e.created_at`;
  return seats.length === 1 ? seats[0] : null;
}

type Match =
  | { kind: "seat"; enrolmentId: string }
  | { kind: "typed"; enrolmentId: string; personId: string }
  | { kind: "none" };

export async function matchCharge(c: Charge): Promise<Match> {
  const tickets = ticketsOf(c);
  const seats: Seat[] = [];
  for (const t of tickets) {
    const seat = await seatFor(t.who, t.cls);
    if (seat && !seats.some((s) => s.id === seat.id)) seats.push(seat);
  }
  // No ticket holder found: the buyer may be one, under their own contact.
  if (seats.length === 0) {
    const classes = tickets.length
      ? tickets.map((t) => t.cls)
      : [orderClass(c)];
    for (const cls of classes) {
      if (!cls) continue;
      const seat = await seatFor(contact(buyerEmail(c), buyerPhone(c)), cls);
      if (seat) {
        seats.push(seat);
        break;
      }
    }
  }
  const typed = seats.find((s) => s.typed);
  if (typed)
    return { kind: "typed", enrolmentId: typed.id, personId: typed.person_id };
  const open = seats.find((s) => !s.paid);
  return open ? { kind: "seat", enrolmentId: open.id } : { kind: "none" };
}

// What the store says was bought, for staff who check or match by hand.
function orderText(c: Charge): string {
  const order = meta(c, "order_id");
  const lines = [
    `AI365 order ${order || "without a number"}: ${meta(c, "ticket_count") || "?"} ticket(s), ${meta(c, "class_name") || c.description || "no class named"} ${meta(c, "class_date")} ${meta(c, "class_language")}`.trim(),
    `Buyer: ${meta(c, "buyer_name") || c.billing_details?.name || "no name"}, ${buyerEmail(c) || "no email"}, ${buyerPhone(c) || "no phone"}`,
  ];
  for (let n = 1; n <= 13; n++) {
    const who = ["name", "email", "phone", "class"]
      .map((k) => meta(c, `ticket${n}_${k}`))
      .filter(Boolean);
    if (who.length) lines.push(`Ticket ${n}: ${who.join(", ")}`);
  }
  return lines.join("\n");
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
            email: buyerEmail(c).trim().toLowerCase() || null,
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
  const about = `AI365 charge ${c.id}. ${meta(c, "order_id") ? `Order ${meta(c, "order_id")}, ${meta(c, "ticket_count")} ticket(s). ` : ""}`;
  await sql`
    UPDATE payment SET notes = ${about} || coalesce(notes, '')
    WHERE id = ${result.paymentId}`;
  await sql`
    UPDATE task
    SET title = 'AI365: ' || title,
        assigned_user_id = coalesce(assigned_user_id, ${await dutySuperAdmin()}),
        notes = notes || ${`\nAI365 Stripe.\n${orderText(c)}`}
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
            ${`AI365 Stripe shows RM ${(c.amount / 100).toFixed(2)} (charge ${c.id}). This seat already has a hand-entered payment, so nothing was added. If it is different money, record it by hand.\n${orderText(c)}`},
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
    notStore: 0,
    skipped: 0,
    failed: [],
  };
  const sql = db();
  // Oldest first, so a second payment for one seat is the one left over.
  for (const c of [...charges].reverse()) {
    try {
      if (meta(c, "source").toLowerCase() !== "store") {
        s.notStore++;
        continue;
      }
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
