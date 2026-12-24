// Copies Stripe refunds onto the SalesProcess payment table (see
// lib/sales/payments/refund-copy.ts). Default is LIST ONLY; --apply writes.
// Usage: node scripts/stripe-refunds-copy.ts [days] [--apply]   (days 1..400, default 400)
// Needs DATABASE_URL and STRIPE_SECRET_KEY. The log shows charge id tails,
// amounts and actions only: no name, email or phone.
import { closeDb, db } from "../lib/sql.ts";
import {
  planRefundCopies,
  type RefundCharge,
  type SpRow,
} from "../lib/sales/payments/refund-copy.ts";

const key = (process.env.STRIPE_SECRET_KEY ?? "").trim();
if (!key) {
  console.error("STRIPE_SECRET_KEY is not set");
  process.exit(2);
}
const args = process.argv.slice(2);
const apply = args.includes("--apply");
const days = Number(args.find((a) => /^\d+$/.test(a)) ?? 400);
if (!Number.isFinite(days) || days <= 0 || days > 400) {
  console.error("days must be between 1 and 400");
  process.exit(2);
}

const charges: RefundCharge[] = [];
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
  const body = (await res.json()) as {
    data: RefundCharge[];
    has_more: boolean;
  };
  charges.push(...body.data);
  if (!body.has_more || body.data.length === 0) break;
  after = body.data[body.data.length - 1].id;
}

const sql = db();
try {
  const rows = (
    await sql`SELECT id, order_id, status, amount_myr::float8 AS amount_myr,
                     refunded_myr::float8 AS refunded_myr, currency, live_mode
              FROM salesprocess_payment WHERE order_id IS NOT NULL`
  ).map((r) => r as unknown as SpRow);
  const plans = planRefundCopies(charges, rows);
  for (const p of plans) console.log(`${p.charge} | ${p.action} | ${p.reason}`);
  const raise = plans.filter((p) => p.action === "raise");
  console.log(
    `refunded charges: ${plans.length}; to raise: ${raise.length}; already same: ${plans.filter((p) => p.action === "same").length}; skipped: ${plans.filter((p) => p.action === "skip").length}`,
  );
  if (apply && raise.length) {
    await sql.begin(async (tx) => {
      for (const p of raise)
        await tx`UPDATE salesprocess_payment
                 SET refunded_myr = ${p.refunded!}, status = ${p.status!}, synced_at = now()
                 WHERE id = ${p.rowId!} AND refunded_myr < ${p.refunded!}`;
    });
    console.log("APPLIED");
  } else
    console.log(
      apply ? "nothing to write" : "LIST ONLY (add --apply to write)",
    );
} finally {
  await closeDb();
}
