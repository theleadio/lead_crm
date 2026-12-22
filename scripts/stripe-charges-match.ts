// Links SalesProcess card payments (Stripe charges that carry no CRM metadata)
// to the CRM sign-ups they paid for. The CRM webhook only reads Checkout
// sessions, so these charges were never recorded (22 Dec 2026).
//
// A charge is written only when ALL hold:
//  - succeeded, MYR, not refunded, not disputed, and no payment row has its
//    payment intent;
//  - the payer's email or phone matches exactly one person;
//  - the description names a class (see CLASS_RULES) and that person has
//    exactly one open sign-up in it that is sold (confirmed or beyond), has no
//    succeeded payment, and whose price equals the charge amount;
//  - that sign-up is claimed by only one charge.
// Everything else is listed, never written.
//
// Usage: node scripts/stripe-charges-match.ts [--apply] [--only=<last 8 of charge id>]
// Needs DATABASE_URL and STRIPE_SECRET_KEY. The log shows no name, email or
// phone: only charge id tails, dates, amounts, enrolment id prefixes and class
// codes. Each written payment's notes carry "SalesProcess charge <id>", so
// they can be found (and undone) with: notes LIKE 'SalesProcess charge %'.
import {
  constants,
  createCipheriv,
  publicEncrypt,
  randomBytes,
} from "node:crypto";
import { writeAudit } from "../lib/audit.ts";
import { closeDb, db, withTransaction } from "../lib/sql.ts";

const key = (process.env.STRIPE_SECRET_KEY ?? "").trim();
if (!key) {
  console.error("STRIPE_SECRET_KEY is not set");
  process.exit(2);
}
const apply = process.argv.includes("--apply");
const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7) ?? "";

// Description of the SalesProcess product -> class code of the CRM class.
const CLASS_RULES: [RegExp, RegExp][] = [
  [/Claude AI Mastery @ AI365 Hub \(RM680\)/, /^claude-ai-mastery-2026-12-29/],
  [/Claude AI Mastery @ AI365 Hub \(RM780\)/, /^claude-ai-mastery-2027-01-13/],
  [/9 Jan 2027/, /^claude-ai-mastery-2027-01-09/],
  [/Youth Edition\) \| 18 Dec/, /^youth-vibe-coding-bootcamp-2026-12/],
  [/AI Full-Stack Building Certification/, /full-stack/],
  [/Professional AI Engineering Certification/, /professional-ai-engineering/],
  [/AI Agentic Automation Certification/, /agentic-automation/],
];

type Charge = {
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

const charges: Charge[] = [];
let after: string | undefined;
const since = Math.floor(Date.now() / 1000) - 120 * 86400;
for (let page = 0; page < 60; page++) {
  const url = new URL("https://api.stripe.com/v1/charges");
  url.searchParams.set("limit", "100");
  url.searchParams.set("created[gte]", String(since));
  if (after) url.searchParams.set("starting_after", after);
  const res = await fetch(url, {
    headers: { authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) {
    console.error(`Stripe answered ${res.status}`);
    process.exit(1);
  }
  const body = (await res.json()) as { data: Charge[]; has_more: boolean };
  charges.push(...body.data);
  if (!body.has_more || body.data.length === 0) break;
  after = body.data[body.data.length - 1].id;
}

const sql = db();
const digits = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "");
const SOLD = ["confirmed", "onboarded", "attended", "completed"];
const verdicts: Record<string, number> = {};
const lines: string[] = [];
const claimed = new Map<string, string>(); // enrolment id -> charge id
type Plan = { charge: Charge; enrolmentId: string; code: string };
const plans: Plan[] = [];
const note = (v: string, c: Charge, extra = "") => {
  verdicts[v] = (verdicts[v] ?? 0) + 1;
  lines.push(
    `${v} | ${new Date(c.created * 1000).toISOString().slice(0, 10)} | ${c.id.slice(-8)} | RM ${(c.amount / 100).toFixed(2)} | ${extra}`,
  );
};

for (const c of charges.sort((a, b) => a.created - b.created)) {
  if (c.status !== "succeeded" || !c.paid) continue;
  if (only && !c.id.endsWith(only)) continue;
  if (c.created < Date.parse("2026-11-01") / 1000) continue; // earlier classes
  const rule = CLASS_RULES.find(([d]) => d.test(c.description ?? ""));
  if (!rule) continue; // older or other products: out of scope here
  if (c.currency.toLowerCase() !== "myr") {
    note("skip-not-myr", c);
    continue;
  }
  if (c.amount_refunded > 0 || c.disputed) {
    note("skip-refunded-or-disputed", c);
    continue;
  }
  if (c.payment_intent) {
    const [have] = await sql`
      SELECT 1 FROM payment WHERE stripe_payment_intent_id = ${c.payment_intent}`;
    if (have) {
      note("already-recorded", c);
      continue;
    }
  }
  const email = (c.billing_details?.email ?? c.receipt_email ?? "")
    .trim()
    .toLowerCase();
  const phone8 = digits(c.billing_details?.phone).slice(-8);
  if (!email && phone8.length !== 8) {
    note("doubtful-no-email-or-phone", c);
    continue;
  }
  const people = await sql`
    SELECT id FROM person
    WHERE (${email} <> '' AND email_norm = ${email})
       OR (${phone8.length === 8}
           AND right(regexp_replace(coalesce(phone_e164, phone, ''), '\\D', '', 'g'), 8) = ${phone8})`;
  if (people.length === 0) {
    note("doubtful-payer-not-in-crm", c, String(rule[1]));
    continue;
  }
  const open = (
    await sql`
      SELECT e.id, e.status, cl.code, e.person_id,
             coalesce(e.price_paid_myr, cl.price_myr)::text AS price,
             EXISTS (SELECT 1 FROM payment p
                     WHERE p.enrolment_id = e.id AND p.status = 'succeeded') AS paid
      FROM enrolment e JOIN class cl ON cl.id = e.class_id
      WHERE e.person_id IN ${sql(people.map((p) => p.id as string))}
        AND e.status <> 'cancelled' AND cl.start_date >= '2026-12-16'`
  ).filter((e) => rule[1].test(e.code as string));
  if (open.length === 0) {
    note("doubtful-no-open-signup-in-class", c, String(rule[1]));
    continue;
  }
  if (open.length > 1) {
    note(
      "doubtful-several-signups",
      c,
      open.map((e) => `${String(e.id).slice(0, 8)} ${e.status}`).join("; "),
    );
    continue;
  }
  const e = open[0];
  const tag = `${String(e.id).slice(0, 8)} ${e.code} ${e.status}`;
  if (e.paid) {
    note("already-has-payment", c, tag);
    continue;
  }
  if (Math.round(Number(e.price) * 100) !== c.amount) {
    note("doubtful-amount-differs", c, `${tag} price ${e.price}`);
    continue;
  }
  if (!SOLD.includes(e.status as string)) {
    note("paid-but-not-confirmed-listed-only", c, tag);
    continue;
  }
  const other = claimed.get(e.id as string);
  if (other) {
    note(
      "doubtful-second-charge-for-same-signup",
      c,
      `${tag} also ${other.slice(-8)}`,
    );
    continue;
  }
  claimed.set(e.id as string, c.id);
  plans.push({
    charge: c,
    enrolmentId: e.id as string,
    code: e.code as string,
  });
  note("exact-match", c, tag);
}

// Optional --pubkey=<base64 PEM>: the sign-ups that still have no payment, with
// names and contacts, are logged ONLY as an encrypted blob for the key owner.
const pubArg = process.argv.find((a) => a.startsWith("--pubkey="))?.slice(9);
if (pubArg) {
  const pub = Buffer.from(pubArg, "base64").toString();
  const rows = await sql`
    SELECT e.id, e.status, cl.code, coalesce(e.price_paid_myr, cl.price_myr)::text AS price,
           p.full_name, p.email_norm AS email, p.phone, p.whatsapp_e164,
           e.booker_person_id IS NOT NULL AS companion
    FROM enrolment e JOIN class cl ON cl.id = e.class_id
    JOIN person p ON p.id = e.person_id
    WHERE e.status <> 'cancelled' AND cl.start_date >= '2026-12-16'
      AND NOT EXISTS (SELECT 1 FROM payment pay
                      WHERE pay.enrolment_id = e.id AND pay.status = 'succeeded')`;
  const dump = JSON.stringify(rows.filter((r) => !claimed.has(r.id as string)));
  const aes = randomBytes(32);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", aes, iv);
  const body = Buffer.concat([cipher.update(dump, "utf8"), cipher.final()]);
  const wrapped = publicEncrypt(
    { key: pub, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" },
    aes,
  );
  const blob = Buffer.concat([
    Buffer.from([wrapped.length >> 8, wrapped.length & 255]),
    wrapped,
    iv,
    cipher.getAuthTag(),
    body,
  ]).toString("base64");
  for (let i = 0; i * 4000 < blob.length; i++)
    console.log(`ENC ${i} ${blob.slice(i * 4000, (i + 1) * 4000)}`);
}
console.log(lines.join("\n"));
console.table(verdicts);
console.log(
  `${plans.length} exact matches; ${apply ? "WRITING" : "list only, nothing written"}`,
);

if (apply) {
  for (const { charge: c, enrolmentId } of plans) {
    await withTransaction(async () => {
      const t = db();
      // A double check inside the transaction: never link one charge twice.
      const [dup] = await t`
        SELECT 1 FROM payment WHERE stripe_payment_intent_id = ${c.payment_intent}
        UNION ALL SELECT 1 FROM payment
        WHERE enrolment_id = ${enrolmentId} AND status = 'succeeded'`;
      if (dup) return;
      const [en] = await t`
        SELECT deal_id FROM enrolment WHERE id = ${enrolmentId} FOR UPDATE`;
      const receipt =
        c.receipt_url && /^https:\/\/[a-z.]*stripe\.com\//.test(c.receipt_url)
          ? c.receipt_url
          : null;
      const [p] = await t`
        INSERT INTO payment (enrolment_id, deal_id, match_status, method, status,
                             amount_myr, stripe_payment_intent_id, paid_at,
                             receipt_url, notes)
        VALUES (${enrolmentId}, ${en.deal_id}, 'matched', 'stripe_card',
                'succeeded', ${(c.amount / 100).toFixed(2)}, ${c.payment_intent},
                ${new Date(c.created * 1000)}, ${receipt},
                ${`SalesProcess charge ${c.id}`})
        RETURNING id`;
      await t`UPDATE enrolment SET updated_at = now() WHERE id = ${enrolmentId}`;
      await t`
        INSERT INTO event_outbox (type, aggregate_type, aggregate_id, payload)
        VALUES ('PaymentRecorded', 'payment', ${p.id},
                ${t.json({ paymentId: p.id as string, enrolmentId, method: "stripe_card", amountMyr: (c.amount / 100).toFixed(2) })})`;
      await writeAudit({
        userId: null,
        action: "create",
        entity: "payment",
        entityId: p.id as string,
        before: null,
        after: {
          enrolment_id: enrolmentId,
          method: "stripe_card",
          amount_myr: (c.amount / 100).toFixed(2),
          source: "salesprocess_charge_backfill",
        },
      });
      console.log(
        `written payment ${String(p.id).slice(0, 8)} for enrolment ${enrolmentId.slice(0, 8)} (${c.id.slice(-8)})`,
      );
    });
  }
}
await closeDb();
