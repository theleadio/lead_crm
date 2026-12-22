import type { NextRequest } from "next/server";
import { apiError, forbidden } from "@/lib/api/errors";
import type { Viewer } from "@/lib/auth/permissions";
import type { UpdateResult } from "./detail-service";
import { keepCorporateFieldsMessage } from "./stage-rules";

export const dealNotFound = () =>
  apiError(404, "not_found", "This deal doesn't exist or was removed.");

// The answer to a write on one deal: PATCH /api/deals/:id and the HRDC ticks.
export function dealWriteResponse(
  result: UpdateResult,
  viewer: Viewer,
  request: NextRequest,
): Response | Promise<Response> {
  switch (result.kind) {
    case "ok":
      return Response.json(result.deal);
    case "not_found":
      return dealNotFound();
    case "forbidden":
      return forbidden(viewer, request, {
        what: "edit deals",
        resource: "deal",
      });
    case "stale":
      return apiError(
        409,
        "stale_edit",
        "Someone else changed this deal while you were editing. Reload to see their version.",
      );
    case "invalid":
      return apiError(
        400,
        "validation_failed",
        "Check the highlighted fields.",
        { fields: result.fields },
      );
    case "corporate_fields_missing":
      // Same code, field names and missing[] as the stage route (§12.5).
      return Response.json(
        {
          error: {
            code: "corporate_fields_missing",
            message: keepCorporateFieldsMessage(result.stage, result.missing),
            missing: result.missing,
          },
        },
        { status: 422 },
      );
    case "lost_reason_required":
      return apiError(422, "lost_reason_required", result.message);
  }
}
