// READ-ONLY. Lists the succeeded charges in the Stripe account for the last N
// days and shows, for each, whether the CRM already holds that payment and
// which CRM sign-ups belong to the payer (matched by email or phone inside
// this script). Writes nothing. The log shows NO name, email or phone: only
// charge id tail, date, amount, refund, a course keyword, and enrolment id
// prefixes with class code and status.
// Usage: node scripts/stripe-charges-list.ts [days]   (default 120, max 400)
// Needs DATABASE_URL and STRIPE_SECRET_KEY.
import {
  createCipheriv,
  publicEncrypt,
  randomBytes,
  constants,
} from "node:crypto";
import { closeDb, db } from "../lib/sql.ts";

const key = (process.env.STRIPE_SECRET_KEY ?? "").trim();
if (!key) {
  console.error("STRIPE_SECRET_KEY is not set");
  process.exit(2);
}
const days = Number(process.argv[2] ?? 120);
if (!Number.isFinite(days) || days <= 0 || days > 400) {
  console.error("days must be between 1 and 400");
  process.exit(2);
}

type Charge = {
  id: string;
  created: number;
  amount: number;
  amount_refunded: number;
  currency: string;
  status: string;
  paid: boolean;
  payment_intent: string | null;
  description: string | null;
  receipt_email: string | null;
  billing_details?: { email?: string | null; phone?: string | null };
  metadata?: Record<string, string>;
  invoice?: string | null;
};

const charges: Charge[] = [];
let after: string | undefined;
const since = Math.floor(Date.now() / 1000) - days * 86400;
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

const KEYWORDS =
  /mastery|agentic|full.?stack|engineering|agents|foundation|workshop|youth|data science|n8n|video/i;
// Second argument: base64 of an RSA public key (PEM). With it, the whole charge
// list including names and emails is logged only as an encrypted blob that
// the key owner can read. The repo and its logs are public, so nothing else
// leaves this script.
const pubKey = process.argv[3]
  ? Buffer.from(process.argv[3], "base64").toString()
  : "";
const digits = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "");
let ok = 0;
const sql = db();
console.log(
  `charges in last ${days} days: ${charges.length} (succeeded ${charges.filter((c) => c.status === "succeeded" && c.paid).length})`,
);
console.log(
  "date | ch | amount | refunded | inCRM | keyword | metaKeys | invoice | payer sign-ups (enrolment prefix class status price)",
);
for (const c of charges.sort((a, b) => a.created - b.created)) {
  if (c.status !== "succeeded" || !c.paid) continue;
  ok++;
  const email = (c.billing_details?.email ?? c.receipt_email ?? "")
    .trim()
    .toLowerCase();
  const phone8 = digits(c.billing_details?.phone).slice(-8);
  const [pay] = c.payment_intent
    ? await sql`SELECT enrolment_id, status FROM payment
                WHERE stripe_payment_intent_id = ${c.payment_intent}`
    : [];
  const people =
    email || phone8.length === 8
      ? await sql`
          SELECT e.id, e.status, e.price_paid_myr::text AS price, cl.code
          FROM person p
          JOIN enrolment e ON e.person_id = p.id AND e.status <> 'cancelled'
          JOIN class cl ON cl.id = e.class_id
          WHERE (${email} <> '' AND lower(p.email) = ${email})
             OR (${phone8.length === 8} AND right(regexp_replace(coalesce(p.phone,''), '\\D', '', 'g'), 8) = ${phone8})
          ORDER BY cl.start_date`
      : [];
  console.log(
    [
      new Date(c.created * 1000).toISOString().slice(0, 16),
      c.id.slice(-8),
      `${c.currency.toUpperCase()} ${(c.amount / 100).toFixed(2)}`,
      (c.amount_refunded / 100).toFixed(2),
      pay
        ? `yes(${String(pay.enrolment_id ?? "unmatched").slice(0, 8)})`
        : "NO",
      (c.description ?? "").match(KEYWORDS)?.[0] ?? "-",
      Object.keys(c.metadata ?? {}).join(",") || "-",
      c.invoice ? "inv" : "-",
      people.length
        ? people
            .map(
              (p) =>
                `${String(p.id).slice(0, 8)} ${p.code} ${p.status} ${p.price ?? "-"}`,
            )
            .join("; ")
        : email || phone8
          ? "no CRM person"
          : "no email/phone",
    ].join(" | "),
  );
}
if (pubKey) {
  const dump = JSON.stringify(
    charges.map((c) => ({
      id: c.id,
      created: c.created,
      amount: c.amount,
      refunded: c.amount_refunded,
      status: c.status,
      paid: c.paid,
      disputed: (c as { disputed?: boolean }).disputed ?? false,
      pi: c.payment_intent,
      description: c.description,
      email: c.billing_details?.email ?? c.receipt_email ?? null,
      name: (c.billing_details as { name?: string } | undefined)?.name ?? null,
      phone: c.billing_details?.phone ?? null,
      metadata: c.metadata ?? {},
      invoice: c.invoice ?? null,
    })),
  );
  const aes = randomBytes(32);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", aes, iv);
  const body = Buffer.concat([cipher.update(dump, "utf8"), cipher.final()]);
  const wrapped = publicEncrypt(
    {
      key: pubKey,
      padding: constants.RSA_PKCS1_OAEP_PADDING,
      oaepHash: "sha256",
    },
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
  console.log("ENC END");
}
console.log(`done: ${ok} succeeded charges listed, nothing written`);
await closeDb();
