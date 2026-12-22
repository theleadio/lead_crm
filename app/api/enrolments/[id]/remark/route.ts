import type { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth/current-user";
import { canWriteEnrolment } from "@/lib/auth/permissions";
import {
  apiError,
  forbidden,
  readIfMatch,
  validationError,
} from "@/lib/api/errors";
import { setRemark } from "@/lib/enrolments/service";
import { enrolmentWriteResponse } from "@/lib/enrolments/write-response";
import { enrolmentRemarkSchema } from "@/lib/validation/enrolment";

// POST /api/enrolments/:id/remark — the staff note on one seat, typed in the
// class roster (22 Dec 2026).
export async function POST(
  request: NextRequest,
  ctx: RouteContext<"/api/enrolments/[id]/remark">,
) {
  const viewer = await getCurrentUser();
  if (!viewer) return apiError(401, "unauthenticated", "Sign in to continue.");
  if (!canWriteEnrolment(viewer))
    return forbidden(viewer, request, {
      what: "change enrolments",
      resource: "enrolment",
    });

  const ifMatch = readIfMatch(request);
  if (ifMatch === null)
    return apiError(
      428,
      "precondition_required",
      "Reload this class and try again.",
    );

  const parsed = enrolmentRemarkSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) return validationError(parsed.error);

  const { id } = await ctx.params;
  const result = await setRemark(id, parsed.data.remark, ifMatch, viewer);
  return enrolmentWriteResponse(result, viewer, request, "change enrolments");
}
