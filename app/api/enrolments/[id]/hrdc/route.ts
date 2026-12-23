import type { NextRequest } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth/current-user";
import { canWriteEnrolment } from "@/lib/auth/permissions";
import {
  apiError,
  forbidden,
  readIfMatch,
  validationError,
} from "@/lib/api/errors";
import { setHrdcSubmitted } from "@/lib/enrolments/service";
import { enrolmentWriteResponse } from "@/lib/enrolments/write-response";

// POST /api/enrolments/:id/hrdc — the "HRDC submitted" tick (11 Dec 2026).
// Moves an unpaid person from "pending" to "HRDC reserved" on the seat bar.
const bodySchema = z.object({ hrdcSubmitted: z.boolean() });

export async function POST(
  request: NextRequest,
  ctx: RouteContext<"/api/enrolments/[id]/hrdc">,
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
      "Reload this enrolment and try again.",
    );

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error);

  const { id } = await ctx.params;
  const result = await setHrdcSubmitted(
    id,
    parsed.data.hrdcSubmitted,
    ifMatch,
    viewer,
  );
  return enrolmentWriteResponse(result, viewer, request, "change enrolments");
}
