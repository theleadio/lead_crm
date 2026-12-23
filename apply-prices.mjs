// Sets course.list_price_myr from docs/superpowers/notes/2026-10-30-programme-price-list.md.
//
//   node --env-file=.env.local apply-prices.mjs          # show what would change
//   node --env-file=.env.local apply-prices.mjs --write  # write it
//
// Changed 1 Dec 2026 (Shawn, after checking with finance): the stored price is
// the **SST-inclusive** price, the figure the customer pays. It is the ex-SST
// list price in the notes file plus 8%, worked out below as a whole number of
// sen. The landing page may show either the inclusive price or the ex-SST
// price plus 8% SST; that breakdown is derived from the stored figure and
// is not stored.
//
// Why inclusive: the CRM checkout charges the stored price exactly and adds no
// tax (lib/payments/checkout.ts), and SalesProcess charged the ex-SST price
// plus 8%. Storing the inclusive price keeps /register at the same amount.
//
// Not the HRDC price (3,500 / 880). A course has one list price; who paid
// the grant rate is `deal.funding_type`, which the who-pays chart reads.
// AI Agents Foundation is its list price, not the 2,700 launch promo
// (2,916.00 inclusive); a promo is not the list.
//
// Staff-set class prices (class.price_myr) are untouched: they win over the
// course price at checkout, so a class that already has one must be entered
// inclusive by hand.
import postgres from "postgres";

const SST_RATE = 8; // percent

// [course, list price before SST]. The write uses the inclusive figure.
const EX_SST = [
  ["AI Agentic Automation Certification", "3200.00"],
  ["AI Full-Stack Building Certification", "3200.00"],
  ["Professional AI Engineering Certification", "3200.00"],
  ["AI for Data Science Certification", "3200.00"],
  ["AI Agents Foundation", "3200.00"],
  ["AI Vibe Coding", "680.00"],
  ["Claude AI Mastery", "680.00"],
  ["AI Agents Online Workshop", "228.00"],
];

// Whole sen in, whole sen out: 680.00 -> 734.40, 228.00 -> 246.24.
function withSst(exSst) {
  const sen = Math.round(Number(exSst) * 100);
  return ((sen * (100 + SST_RATE)) / 100 / 100).toFixed(2);
}

const PRICES = EX_SST.map(([name, ex]) => [name, withSst(ex)]);

const write = process.argv.includes("--write");
const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set (run with --env-file=.env.local).");
  process.exit(1);
}
const sql = postgres(url, {
  ssl: url.includes("sslmode=disable") ? false : "require",
  max: 1,
  prepare: !url.includes(":6543"),
});

const before = await sql`
  SELECT name_en, list_price_myr::text AS price FROM course ORDER BY name_en`;
const known = new Map(PRICES);
const unmatched = PRICES.filter(
  ([name]) => !before.some((c) => c.name_en === name),
);

console.table(
  before.map((c) => ({
    course: c.name_en,
    now: c.price ?? "—",
    becomes: known.get(c.name_en) ?? "(not in the price list)",
  })),
);
if (unmatched.length)
  console.warn(
    "Not found in the database, so skipped:",
    unmatched.map(([n]) => n).join(", "),
  );

if (!write) {
  console.log("\nDry run. Re-run with --write to apply.");
} else {
  let changed = 0;
  for (const [name, price] of PRICES) {
    const rows = await sql`
      UPDATE course SET list_price_myr = ${price}, updated_at = now()
      WHERE name_en = ${name} RETURNING id`;
    changed += rows.length;
  }
  console.log(`\nSet list_price_myr on ${changed} courses.`);
}

await sql.end();
