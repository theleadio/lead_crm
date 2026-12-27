import { writeAudit } from "../audit.ts";
import type { Viewer } from "../auth/permissions.ts";
import { isUuid } from "../people/service.ts";
import { db } from "../sql.ts";
import { signRead } from "../uploads/signer.ts";
import { enquiryAccessSql } from "./access.ts";

// One file a customer attached on the help form, for the staff who may see
// that enquiry (the same condition as the ticket page). Only keys the help
// form itself stored (`support/…`) are ever signed. The read is audit-logged.
export type AttachmentResult =
  { kind: "ok"; url: string } | { kind: "not_found" };

export async function readEnquiryAttachment(
  viewer: Viewer,
  enquiryId: string,
  messageId: string,
  index: number,
): Promise<AttachmentResult> {
  if (!isUuid(enquiryId) || !isUuid(messageId)) return { kind: "not_found" };
  if (!Number.isInteger(index) || index < 0) return { kind: "not_found" };
  const sql = db();
  const [row] = await sql`
    SELECT m.attachment_paths
    FROM enquiry e
    JOIN conversation_message m ON m.conversation_id = e.conversation_id
    WHERE e.id = ${enquiryId} AND m.id = ${messageId}
      AND ${enquiryAccessSql(sql, viewer, "read")}`;
  const paths = (row?.attachment_paths as string[] | undefined) ?? [];
  const key = paths[index];
  if (!key || !key.startsWith("support/") || key.includes(".."))
    return { kind: "not_found" };
  await writeAudit({
    userId: viewer.id,
    action: "view",
    entity: "enquiry",
    entityId: enquiryId,
    before: null,
    after: { attachment: true },
  });
  return { kind: "ok", url: await signRead(key, { download: true }) };
}
