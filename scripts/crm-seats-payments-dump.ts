// Read-only. Dumps every seat (cancelled ones too), every payment and the
// SalesProcess payment table with the person each SalesProcess contact is
// linked to, as an ENCRYPTED blob only the key owner can read. The repo and
// its Actions logs are public: only counts are printed in clear. Never reads
// ic_number. Writes nothing.
//
// Usage: node scripts/crm-seats-payments-dump.ts <base64 RSA public key PEM>
// Needs DATABASE_URL.
import {
  constants,
  createCipheriv,
  publicEncrypt,
  randomBytes,
} from "node:crypto";
import { closeDb, db } from "../lib/sql.ts";

const pubArg = process.argv[2];
if (!pubArg) {
  console.error("Pass the base64 public key as the first argument");
  process.exit(2);
}
const pub = Buffer.from(pubArg, "base64").toString();

const sql = db();
const seats = await sql`
  SELECT e.id, e.person_id, e.status, e.created_at::text AS created_at,
         cl.code AS class_code, cl.start_date::text AS start_date,
         e.price_paid_myr::text AS price, e.sheet_payment, e.funding_type,
         e.payer_type, e.remark, e.signup_source,
         e.booker_person_id IS NOT NULL AS companion,
         p.full_name, p.email_norm AS email, p.phone, p.phone_e164,
         p.whatsapp_e164, p.merged_into_id, p.deleted_at IS NOT NULL AS deleted
  FROM enrolment e
  JOIN class cl ON cl.id = e.class_id
  JOIN person p ON p.id = e.person_id
  WHERE cl.start_date >= date '2026-01-01'
  ORDER BY cl.start_date, cl.code, e.created_at`;
const payments = await sql`
  SELECT pay.id, pay.enrolment_id, pay.status, pay.method,
         pay.amount_myr::text AS amount, pay.refunded_amount_myr::text AS refunded,
         pay.paid_at::text AS paid_at, pay.created_at::text AS created_at,
         pay.notes, pay.reference_no, pay.match_status
  FROM payment pay`;
const spPayments = await sql`
  SELECT sp.id, sp.ghl_contact_id, sp.status, sp.amount_myr::text AS amount,
         sp.refunded_myr::text AS refunded, sp.product, sp.live_mode,
         sp.paid_at::text AS paid_at
  FROM salesprocess_payment sp`;
const contacts = await sql`
  SELECT DISTINCT substr(t.external_ref, 5) AS ghl_contact_id, t.person_id
  FROM touchpoint t WHERE t.external_ref LIKE 'ghl:%'`;

const dump = JSON.stringify({
  at: new Date().toISOString(),
  seats,
  payments,
  spPayments,
  contacts,
});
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
console.log(
  `${seats.length} seats, ${payments.length} payments, ${spPayments.length} SalesProcess payments, ${contacts.length} contact links`,
);
for (let i = 0; i * 4000 < blob.length; i++)
  console.log(`ENC ${i} ${blob.slice(i * 4000, (i + 1) * 4000)}`);
console.log("ENC END");
await closeDb();
