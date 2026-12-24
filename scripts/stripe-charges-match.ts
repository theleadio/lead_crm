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
// The rest is listed. One the job still can't link a day after it was paid (from
// 9 Dec 2026) is saved as an unmatched payment for the Match payment screen.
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
import {
  planCharge,
  queueCharge,
  recordCharge,
  type SpCharge,
  type Verdict,
} from "../lib/sales/payments/charge-match.ts";
import { closeDb, db } from "../lib/sql.ts";

const key = (process.env.STRIPE_SECRET_KEY ?? "").trim();
if (!key) {
  console.error("STRIPE_SECRET_KEY is not set");
  process.exit(2);
}
const apply = process.argv.includes("--apply");
const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7) ?? "";

const charges: SpCharge[] = [];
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
  const body = (await res.json()) as { data: SpCharge[]; has_more: boolean };
  charges.push(...body.data);
  if (!body.has_more || body.data.length === 0) break;
  after = body.data[body.data.length - 1].id;
}

const sql = db();
const verdicts: Record<string, number> = {};
const lines: string[] = [];
const claimed = new Map<string, string>(); // enrolment id -> charge id
const plans: { charge: SpCharge; enrolmentId: string }[] = [];
const rest: { charge: SpCharge; verdict: Verdict }[] = [];
for (const c of charges.sort((a, b) => a.created - b.created)) {
  if (only && !c.id.endsWith(only)) continue;
  const v = await planCharge(c, claimed);
  if (!v) continue;
  verdicts[v.verdict] = (verdicts[v.verdict] ?? 0) + 1;
  lines.push(
    `${v.verdict} | ${new Date(c.created * 1000).toISOString().slice(0, 10)} | ${c.id.slice(-8)} | RM ${(c.amount / 100).toFixed(2)} | ${v.extra}`,
  );
  if (v.enrolmentId) plans.push({ charge: c, enrolmentId: v.enrolmentId });
  else rest.push({ charge: c, verdict: v });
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
    const id = await recordCharge(
      c,
      enrolmentId,
      "salesprocess_charge_backfill",
    );
    console.log(
      id
        ? `written payment ${id.slice(0, 8)} for enrolment ${enrolmentId.slice(0, 8)} (${c.id.slice(-8)})`
        : `skipped ${c.id.slice(-8)}: already has a payment`,
    );
  }
  for (const { charge: c, verdict } of rest) {
    const id = await queueCharge(c, verdict, Date.now());
    if (id)
      console.log(`to match: ${c.id.slice(-8)} payment ${id.slice(0, 8)}`);
  }
}
await closeDb();
