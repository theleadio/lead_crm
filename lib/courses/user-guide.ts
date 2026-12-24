import { writeAudit } from "../audit.ts";
import { canWriteBrochure, type Viewer } from "../auth/permissions.ts";
import type { FileSaveResult } from "../deals/hrdc-files.ts";
import { isUuid } from "../people/service.ts";
import { db, withTransaction } from "../sql.ts";
import { checkPdf } from "../uploads/pdf.ts";
import type { readObject } from "../uploads/signer.ts";

// The HRDC user guide PDF sent with HRDC grant emails (24 Dec 2026). One per
// course: it names the course's title and code at HRD Corp, not a class's date.
// The brochure's roles keep it.

export const userGuidePrefix = (courseId: string) => `course/${courseId}`;

export async function saveUserGuide(
  id: string,
  key: string,
  // As uploaded: the customer gets the file under this name.
  name: string | null,
  viewer: Viewer,
  read?: typeof readObject,
): Promise<FileSaveResult> {
  if (!canWriteBrochure(viewer)) return { kind: "forbidden" };
  if (!isUuid(id)) return { kind: "not_found" };
  const file = await checkPdf(key, userGuidePrefix(id), read);
  if (!file.ok) return { kind: "invalid", message: file.message };
  return withTransaction(async (): Promise<FileSaveResult> => {
    const [course] = await db()`
      SELECT hrdc_user_guide_key, hrdc_user_guide_name
      FROM course WHERE id = ${id} FOR UPDATE`;
    if (!course) return { kind: "not_found" };
    await db()`
      UPDATE course SET hrdc_user_guide_key = ${key}, hrdc_user_guide_name = ${name}
      WHERE id = ${id}`;
    await writeAudit({
      userId: viewer.id,
      action: "update",
      entity: "course",
      entityId: id,
      before: { ...course },
      after: { hrdc_user_guide_key: key, hrdc_user_guide_name: name },
    });
    return { kind: "ok" };
  });
}

export async function userGuideKey(id: string): Promise<string | null> {
  if (!isUuid(id)) return null;
  const [course] = await db()`
    SELECT hrdc_user_guide_key FROM course WHERE id = ${id}`;
  return (course?.hrdc_user_guide_key as string | null) ?? null;
}
