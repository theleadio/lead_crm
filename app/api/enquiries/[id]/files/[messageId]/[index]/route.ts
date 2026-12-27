import type { NextRequest } from "next/server";
import { apiError, forbidden } from "@/lib/api/errors";
import { getCurrentUser } from "@/lib/auth/current-user";
import { mayUseEnquiries } from "@/lib/enquiries/access";
import { readEnquiryAttachment } from "@/lib/enquiries/attachment";

// GET /api/enquiries/:id/files/:messageId/:index — opens one file the customer
// attached on the help form. Signed-in staff who may see the enquiry only; the
// signed URL lives 60 seconds and the read is audit-logged.
export async function GET(
  request: NextRequest,
  ctx: RouteContext<"/api/enquiries/[id]/files/[messageId]/[index]">,
) {
  const viewer = await getCurrentUser();
  if (!viewer) return apiError(401, "unauthenticated", "Sign in to continue.");
  if (!(await mayUseEnquiries(viewer, "read")))
    return forbidden(viewer, request, {
      what: "enquiry files",
      resource: "enquiry",
    });
  const { id, messageId, index } = await ctx.params;
  const result = await readEnquiryAttachment(
    viewer,
    id,
    messageId,
    Number(index),
  );
  if (result.kind === "not_found")
    return apiError(404, "not_found", "That file isn't available.");
  return Response.redirect(result.url, 302);
}
