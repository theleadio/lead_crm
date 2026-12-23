// Read-only. Dumps every open sign-up of current and upcoming classes, with the
// person's contact details, as an ENCRYPTED blob only the key owner can read:
// the repo and its Actions logs are public, so nothing but counts is ever
// printed in clear. Used by the sheet check (scripts/sheet-check/), which runs
// in a scheduled Claude session with no browser (22 Dec 2026).
//
// Usage: node scripts/crm-signups-dump.ts <base64 RSA public key PEM>
// Needs DATABASE_URL. Writes nothing.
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
const rows = await sql`
  SELECT e.id, e.person_id, e.status, cl.id AS class_id, cl.code AS class_code,
         cl.start_date::text AS start_date,
         e.price_paid_myr::text AS price, e.sheet_payment,
         e.booker_person_id IS NOT NULL AS companion,
         p.full_name, p.email_norm AS email, p.phone, p.phone_e164,
         p.whatsapp_e164, p.notes, e.payer_type, e.funding_type, e.remark,
         (SELECT coalesce(sum(pay.amount_myr), 0)::text FROM payment pay
          WHERE pay.enrolment_id = e.id AND pay.status = 'succeeded') AS paid_myr,
         (SELECT count(*)::int FROM payment pay
          WHERE pay.enrolment_id = e.id AND pay.status = 'succeeded') AS paid_n
  FROM enrolment e
  JOIN class cl ON cl.id = e.class_id
  JOIN person p ON p.id = e.person_id
  WHERE e.status <> 'cancelled'
    AND cl.end_date >= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date - 1
  ORDER BY cl.start_date, cl.code, e.created_at`;

const dump = JSON.stringify({
  at: new Date().toISOString(),
  rows,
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
const classes = new Set(rows.map((r) => r.class_code as string));
console.log(`${rows.length} open sign-ups in ${classes.size} classes`);
for (let i = 0; i * 4000 < blob.length; i++)
  console.log(`ENC ${i} ${blob.slice(i * 4000, (i + 1) * 4000)}`);
console.log("ENC END");
await closeDb();
