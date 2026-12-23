import { writeAudit } from "../audit.ts";
import { db } from "../sql.ts";

// An HRDC deal's Value is the course's HRDC fee for everyone the company
// sends (Zixuan, 23 Dec 2026), until someone types their own.

export async function hrdcValue(
  courseId: string | null,
  headcount: number | null,
): Promise<string | null> {
  if (!courseId || !headcount) return null;
  const [row] = await db()`
    SELECT (hrdc_fee_myr * ${headcount}::int)::numeric(12,2)::text AS value
    FROM course WHERE id = ${courseId}`;
  return (row?.value as string | null) ?? null;
}

// A course's fee changed: open deals still at the old figure follow it. Not
// one with a quotation: the company has seen that price.
export async function refreshHrdcValues(
  courseId: string,
  oldFee: string | null,
  userId: string,
): Promise<void> {
  const sql = db();
  const deals = await sql`
    UPDATE deal d SET amount_myr = co.hrdc_fee_myr * d.headcount
    FROM course co
    WHERE co.id = ${courseId} AND d.course_id = co.id AND d.deleted_at IS NULL
      AND d.pipeline = 'corporate' AND d.funding_type = 'hrdc'
      AND d.stage NOT IN ('won', 'lost')
      AND d.hrdc_quote_id IS NULL AND d.hrdc_document_key IS NULL
      AND co.hrdc_fee_myr * d.headcount IS NOT NULL
      AND d.amount_myr IS NOT DISTINCT FROM
          (${oldFee}::numeric * d.headcount)::numeric(12,2)
    RETURNING d.id, d.amount_myr::text AS value,
              (${oldFee}::numeric * d.headcount)::numeric(12,2)::text AS old`;
  for (const d of deals)
    await writeAudit({
      userId,
      action: "update",
      entity: "deal",
      entityId: d.id,
      before: { amount_myr: d.old },
      after: { amount_myr: d.value, setBy: "hrdc_fee" },
    });
}

// For a deal just opened or filled in by a form. Inside the caller's
// transaction; a Value already there stays.
export async function fillHrdcValue(
  dealId: string,
  userId: string | null,
): Promise<void> {
  const [filled] = await db()`
    UPDATE deal d SET amount_myr = co.hrdc_fee_myr * d.headcount
    FROM course co
    WHERE d.id = ${dealId} AND co.id = d.course_id
      AND d.pipeline = 'corporate' AND d.funding_type = 'hrdc'
      AND d.stage NOT IN ('won', 'lost') AND d.amount_myr IS NULL
      AND co.hrdc_fee_myr * d.headcount IS NOT NULL
    RETURNING d.amount_myr::text AS value`;
  if (filled)
    await writeAudit({
      userId,
      action: "update",
      entity: "deal",
      entityId: dealId,
      before: { amount_myr: null },
      after: { amount_myr: filled.value, setBy: "hrdc_fee" },
    });
}
