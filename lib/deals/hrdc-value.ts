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
