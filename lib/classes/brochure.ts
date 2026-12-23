import type postgres from "postgres";
import { writeAudit } from "../audit.ts";
import { canWriteBrochure, type Viewer } from "../auth/permissions.ts";
import type { FileSaveResult } from "../deals/hrdc-files.ts";
import { isUuid } from "../people/service.ts";
import { db, withTransaction } from "../sql.ts";
import { checkPdf } from "../uploads/pdf.ts";
import type { readObject } from "../uploads/signer.ts";

// The brochure PDF sent with HRDC grant emails. One per class, because it
// names that class's dates and venue (Zixuan, 23 Dec 2026). A class without
// one gets no other class's.
// shortcut: course.hrdc_brochure_key (042) is no longer read; drop it in a
// later migration, once the code that reads it is off the live site.

export const brochurePrefix = (classId: string) => `class/${classId}`;

// The class whose brochure a deal sends: its own, or while that is blank its
// participants' first. Expects deal aliased as `d`; joins as `bc`.
export const brochureClassJoin = (sql: postgres.Sql) => sql`
  LEFT JOIN class bc ON bc.id = coalesce(d.class_id,
    (SELECT e.class_id FROM enrolment e JOIN class ec ON ec.id = e.class_id
     WHERE e.deal_id = d.id
       AND e.status NOT IN ('cancelled', 'refunded', 'transferred')
     ORDER BY ec.start_date, ec.id LIMIT 1))`;

export async function saveBrochure(
  id: string,
  key: string,
  viewer: Viewer,
  read?: typeof readObject,
): Promise<FileSaveResult> {
  if (!canWriteBrochure(viewer)) return { kind: "forbidden" };
  if (!isUuid(id)) return { kind: "not_found" };
  const file = await checkPdf(key, brochurePrefix(id), read);
  if (!file.ok) return { kind: "invalid", message: file.message };
  return withTransaction(async (): Promise<FileSaveResult> => {
    const [cls] = await db()`
      SELECT hrdc_brochure_key FROM class WHERE id = ${id} FOR UPDATE`;
    if (!cls) return { kind: "not_found" };
    await db()`UPDATE class SET hrdc_brochure_key = ${key} WHERE id = ${id}`;
    await writeAudit({
      userId: viewer.id,
      action: "update",
      entity: "class",
      entityId: id,
      before: { hrdc_brochure_key: cls.hrdc_brochure_key },
      after: { hrdc_brochure_key: key },
    });
    return { kind: "ok" };
  });
}

export async function brochureKey(id: string): Promise<string | null> {
  if (!isUuid(id)) return null;
  const [cls] = await db()`
    SELECT hrdc_brochure_key FROM class WHERE id = ${id}`;
  return (cls?.hrdc_brochure_key as string | null) ?? null;
}
