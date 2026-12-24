import type { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, forbidden, validationError } from "@/lib/api/errors";
import type { Viewer } from "@/lib/auth/permissions";
import type { FileSaveResult } from "@/lib/deals/hrdc-files";
import { proofKeyFor, signRead, signUpload } from "./signer";

// The three answers the quotation, brochure and user guide routes share: a signed upload,
// the check-and-save, and a link that lasts a minute.

export async function startUpload(prefix: string): Promise<Response> {
  const key = proofKeyFor(prefix);
  try {
    const { uploadUrl } = await signUpload(key);
    return Response.json({ uploadUrl, key });
  } catch (err) {
    console.error("pdf upload could not be signed", err);
    return apiError(
      503,
      "upload_unavailable",
      "Files can't be uploaded right now. Try again later.",
    );
  }
}

const saveSchema = z.strictObject({
  key: z.string().min(1).max(200),
  // The file's own name, for a record that keeps it.
  name: z.string().trim().min(1).max(200).optional(),
});

export async function finishUpload(
  request: NextRequest,
  viewer: Viewer,
  what: { what: string; resource: "deal" | "class" },
  save: (key: string, name: string | null) => Promise<FileSaveResult>,
): Promise<Response> {
  const parsed = saveSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error);
  const r = await save(parsed.data.key, parsed.data.name ?? null);
  switch (r.kind) {
    case "ok":
      return Response.json({ ok: true });
    case "forbidden":
      return forbidden(viewer, request, what);
    case "not_found":
      return apiError(404, "not_found", "This record doesn't exist.");
    case "invalid":
      return apiError(422, "invalid_file", r.message);
  }
}

export async function openFile(key: string | null): Promise<Response> {
  if (!key) return apiError(404, "not_found", "There is no file here yet.");
  return Response.redirect(await signRead(key), 302);
}
