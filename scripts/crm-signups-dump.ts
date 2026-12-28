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
  SELECT e.id, e.status, e.lms_enrollment_id, e.cancelled_reason,
         e.person_id, e.class_id,
         (SELECT coalesce(jsonb_agg(jsonb_build_object('kind', n.kind, 'at', n.created_at::text, 'sent', n.sent_at::text, 'skipped', n.skipped_reason, 'dead', n.dead_at::text, 'err', left(coalesce(n.last_error, ''), 200), 'tries', n.attempts) ORDER BY n.created_at), '[]'::jsonb)
            FROM sales.lms_notice n WHERE n.ref_id = e.id) AS notices,
         (SELECT count(*)::int FROM enrolment o WHERE o.lms_enrollment_id IS NOT NULL AND o.lms_enrollment_id = e.lms_enrollment_id) AS same_lms_id_seats
  FROM enrolment e
  WHERE e.id::text LIKE 'd19128b7%' OR e.id::text LIKE '2809fd2b%'`;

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
const classes = new Set(rows.map((r) => r.class_id as string));
console.log(`${rows.length} open sign-ups in ${classes.size} classes`);
for (let i = 0; i * 4000 < blob.length; i++)
  console.log(`ENC ${i} ${blob.slice(i * 4000, (i + 1) * 4000)}`);
console.log("ENC END");
await closeDb();
