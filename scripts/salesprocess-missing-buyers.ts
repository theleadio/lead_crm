// Writes the SalesProcess contact ids of recent paid orders whose buyer is not
// a CRM person yet (no touchpoint ghl:<id>), one per line, to the file given.
// The hourly intake reads just those contacts, so it never has to fetch all of
// them (the nightly job does). Prints a count only: the log is public.
import { writeFileSync } from "node:fs";
import postgres from "postgres";

const out = process.argv[2];
if (!out || !process.env.DATABASE_URL) {
  console.error("usage: salesprocess-missing-buyers.ts <ids-file>");
  process.exit(1);
}
const sql = postgres(process.env.DATABASE_URL, {
  ssl: process.env.DATABASE_URL.includes("sslmode=disable") ? false : "require",
  max: 1,
  onnotice: () => {},
});
try {
  const rows = await sql`
    SELECT DISTINCT sp.ghl_contact_id AS id FROM salesprocess_payment sp
    WHERE sp.live_mode AND sp.status IN ('succeeded','partially_refunded')
      AND sp.paid_at > now() - interval '14 days'
      AND NOT EXISTS (SELECT 1 FROM touchpoint t WHERE t.external_ref = 'ghl:' || sp.ghl_contact_id)`;
  writeFileSync(out, rows.map((r) => r.id).join("\n"));
  console.log(`buyers not in the CRM yet: ${rows.length}`);
} finally {
  await sql.end();
}
