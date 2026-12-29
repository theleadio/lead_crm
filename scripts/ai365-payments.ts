// Records payments made on AI365's own Stripe account (scripts/ai365/pull.ts).
// Usage: node scripts/ai365-payments.ts [--apply]   (without it: counts only)
// Needs DATABASE_URL, STRIPE_AI365_SECRET_KEY (restricted, Charges: Read) and
// AI365_PULL_SINCE (ISO time; nothing paid before it is recorded). The repo is
// public, so it prints counts and charge ids only, never a name or email.
import { closeDb } from "../lib/sales/sql.ts";
import { pullAi365 } from "./ai365/pull.ts";

const key = (process.env.STRIPE_AI365_SECRET_KEY ?? "").trim();
const since = new Date((process.env.AI365_PULL_SINCE ?? "").trim());
if (!key || Number.isNaN(since.getTime())) {
  console.error("STRIPE_AI365_SECRET_KEY and AI365_PULL_SINCE must be set");
  process.exit(2);
}
const apply = process.argv.includes("--apply");

let failed = 0;
try {
  const { failed: errors, ...counts } = await pullAi365({ key, since, apply });
  console.log(apply ? "AI365 payments:" : "AI365 preview, nothing written:");
  console.table(counts);
  for (const f of errors) console.error(`  failed ${f.chargeId}: ${f.message}`);
  failed = errors.length;
} finally {
  await closeDb();
}
process.exit(failed ? 1 : 0);
