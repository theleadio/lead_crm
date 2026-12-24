import { writeAudit } from "../audit.ts";
import { db } from "../sql.ts";

// An HRDC deal's participants work for its company, so their own page and the
// company's page say so too, and the LMS gets the company name. Somebody who
// already has a company keeps it. Runs inside the caller's transaction.
export async function linkParticipants(
  dealId: string,
  userId: string,
  // The company this deal had until now, when it was changed for another.
  oldCompanyId?: string | null,
): Promise<void> {
  const sql = db();
  const participants = sql`
    SELECT e.person_id FROM enrolment e
    WHERE e.deal_id = ${dealId}
      AND e.status NOT IN ('cancelled', 'refunded', 'transferred')`;
  if (oldCompanyId) {
    // Only links made since the deal began: older ones are not its doing.
    const ended = await sql`
      UPDATE company_membership m
      SET end_date = greatest(current_date, m.start_date)
      FROM deal d
      WHERE d.id = ${dealId} AND d.pipeline = 'corporate'
        AND m.company_id = ${oldCompanyId} AND m.end_date IS NULL
        AND m.created_at >= d.created_at
        AND m.person_id IN (${participants})
      RETURNING m.id, m.end_date::text AS end_date`;
    for (const m of ended)
      await writeAudit({
        userId,
        action: "update",
        entity: "company_membership",
        entityId: m.id as string,
        before: { endDate: null },
        after: { endDate: m.end_date, dealId },
      });
  }
  const linked = await sql`
    INSERT INTO company_membership
      (person_id, company_id, job_title, start_date, created_by)
    SELECT p.id, c.id, p.job_title, current_date, ${userId}
    FROM deal d
    JOIN company c ON c.id = d.company_id AND c.deleted_at IS NULL
    JOIN person p ON p.id IN (${participants}) AND p.deleted_at IS NULL
    WHERE d.id = ${dealId} AND d.pipeline = 'corporate'
      AND NOT EXISTS (
        SELECT 1 FROM company_membership m
        JOIN company co ON co.id = m.company_id AND co.deleted_at IS NULL
        WHERE m.person_id = p.id AND m.end_date IS NULL)
    ON CONFLICT DO NOTHING
    RETURNING id, person_id, company_id`;
  for (const m of linked)
    await writeAudit({
      userId,
      action: "create",
      entity: "company_membership",
      entityId: m.id as string,
      before: null,
      after: { personId: m.person_id, companyId: m.company_id, dealId },
    });
}
