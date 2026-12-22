// Confirms paid Stripe Checkout Sessions that the webhook never delivered:
// lists the last N hours of sessions at Stripe, and for every paid one with no
// payment row records the payment and confirms the seat (same code as the
// webhook). Safe to run at any time and as often as wanted.
// Usage: node scripts/stripe-reconcile.ts [hours] [--list]   (default 72)
// --list writes nothing: it only counts what a real run would record.
// Needs DATABASE_URL and STRIPE_SECRET_KEY. Prints counts and session ids
// only, never a name or email.
import { closeDb } from "../lib/sql.ts";
import {
  listRecent,
  reconcileRecent,
} from "../lib/sales/payments/stripe-reconcile.ts";

const key = (process.env.STRIPE_SECRET_KEY ?? "").trim();
if (!key) {
  console.error("STRIPE_SECRET_KEY is not set");
  process.exit(2);
}
const listOnly = process.argv.includes("--list");
const hours = Number(
  process.argv.slice(2).find((a) => !a.startsWith("--")) ?? 72,
);
if (!Number.isFinite(hours) || hours <= 0 || hours > 24 * 31) {
  console.error("hours must be between 1 and 744");
  process.exit(2);
}

let failed = 0;
try {
  if (listOnly) {
    const l = await listRecent(key, hours);
    console.log(`stripe list-only (last ${hours}h), nothing written:`);
    console.table({ ...l, byHost: JSON.stringify(l.byHost) });
    process.exit(0);
  }
  const s = await reconcileRecent(key, hours);
  console.log(
    `stripe reconcile (last ${hours}h): ${s.sessions} sessions, ${s.paid} paid, ` +
      `${s.alreadyRecorded} already recorded, ${s.recorded} newly confirmed, ` +
      `${s.unmatched} stored unmatched, ${s.failed.length} failed`,
  );
  for (const f of s.failed)
    console.error(`  failed ${f.sessionId}: ${f.message}`);
  failed = s.failed.length;
} finally {
  await closeDb();
}
process.exit(failed ? 1 : 0);
