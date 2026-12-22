import type { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth/current-user";
import { permissionFor } from "@/lib/auth/permissions";
import {
  apiError,
  forbidden,
  readIfMatch,
  validationError,
} from "@/lib/api/errors";
import { getEnrolment, updateEnrolmentDetails } from "@/lib/enrolments/service";
import { enrolmentWriteResponse } from "@/lib/enrolments/write-response";
import { enrolmentDetailsSchema } from "@/lib/validation/enrolment";

// GET /api/enrolments/:id — one enrolment for §9.11, including the `version`
// every write sends back as If-Match (§7). Readable by the five roles on the
// §6 enrolment row; marketing and part_time have no access at all, and their
// denial is audit-logged like any other (§6).
export async function GET(
  request: NextRequest,
  ctx: RouteContext<"/api/enrolments/[id]">,
) {
  const viewer = await getCurrentUser();
  if (!viewer) return apiError(401, "unauthenticated", "Sign in to continue.");
  if (!permissionFor(viewer, "enrolment", "read").allowed)
    return forbidden(viewer, request, {
      what: "enrolments",
      resource: "enrolment",
    });

  const { id } = await ctx.params;
  const found = await getEnrolment(id, viewer);
  if (!found)
    return apiError(404, "not_found", "This enrolment doesn't exist.");
  return Response.json(found);
}

// PATCH /api/enrolments/:id — the Edit dialog: IC number, booked by, price
// paid and remark, all saved or none. Who may change which is the service's.
export async function PATCH(
  request: NextRequest,
  ctx: RouteContext<"/api/enrolments/[id]">,
) {
  const viewer = await getCurrentUser();
  if (!viewer) return apiError(401, "unauthenticated", "Sign in to continue.");
  if (!permissionFor(viewer, "enrolment", "read").allowed)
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

  const parsed = enrolmentDetailsSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) return validationError(parsed.error);

  const { id } = await ctx.params;
  const result = await updateEnrolmentDetails(id, parsed.data, ifMatch, viewer);
  return enrolmentWriteResponse(result, viewer, request, "change enrolments");
}
