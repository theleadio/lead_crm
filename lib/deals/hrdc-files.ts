import { writeAudit } from "../audit.ts";
import {
  canWriteDealIn,
  permissionFor,
  type Viewer,
} from "../auth/permissions.ts";
import { isUuid } from "../people/service.ts";
import { db, withTransaction } from "../sql.ts";
import { checkPdf } from "../uploads/pdf.ts";
import type { readObject } from "../uploads/signer.ts";

export type FileSaveResult =
  | { kind: "ok" }
  | { kind: "forbidden" }
  | { kind: "not_found" }
  | { kind: "invalid"; message: string };

// Takes a quotation off a deal, its PDF too.
export const NO_QUOTATION = {
  hrdc_quote_id: null,
  hrdc_quote_number: null,
  hrdc_quote_link: null,
  hrdc_document_key: null,
};

export const quotationPrefix = (dealId: string) => `deal/${dealId}`;

// The quotation PDF, uploaded by hand. hrdc-bukku.ts makes one in Bukku.
export async function saveQuotation(
  dealId: string,
  key: string,
  viewer: Viewer,
  read?: typeof readObject,
): Promise<FileSaveResult> {
  if (!canWriteDealIn(viewer, "corporate")) return { kind: "forbidden" };
  if (!isUuid(dealId)) return { kind: "not_found" };
  // Before the row lock: this waits on the file store.
  const file = await checkPdf(key, quotationPrefix(dealId), read);
  if (!file.ok) return { kind: "invalid", message: file.message };
  return withTransaction(async (): Promise<FileSaveResult> => {
    const [deal] = await db()`
      SELECT hrdc_document_key FROM deal
      WHERE id = ${dealId} AND deleted_at IS NULL AND pipeline = 'corporate'
      FOR UPDATE`;
    if (!deal) return { kind: "not_found" };
    await db()`UPDATE deal SET hrdc_document_key = ${key} WHERE id = ${dealId}`;
    await writeAudit({
      userId: viewer.id,
      action: "update",
      entity: "deal",
      entityId: dealId,
      before: { hrdc_document_key: deal.hrdc_document_key },
      after: { hrdc_document_key: key },
    });
    return { kind: "ok" };
  });
}

export async function quotationKey(
  dealId: string,
  viewer: Viewer,
): Promise<string | null> {
  if (!isUuid(dealId) || !permissionFor(viewer, "deal", "read").allowed)
    return null;
  const [deal] = await db()`
    SELECT hrdc_document_key FROM deal
    WHERE id = ${dealId} AND deleted_at IS NULL`;
  return (deal?.hrdc_document_key as string | null) ?? null;
}
