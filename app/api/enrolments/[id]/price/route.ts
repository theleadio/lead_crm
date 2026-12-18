import type { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth/current-user";
import { canWriteEnrolment } from "@/lib/auth/permissions";
import {
  apiError,
  forbidden,
  readIfMatch,
  validationError,
} from "@/lib/api/errors";
import { setPricePaid } from "@/lib/enrolments/service";
import { enrolmentWriteResponse } from "@/lib/enrolments/write-response";
import { enrolmentPriceSchema } from "@/lib/validation/enrolment";

// POST /api/enrolments/:id/price — edit the price paid, for special discounts
// (18 Dec 2026). super_admin and operations on any enrolment; sales only where
// they own the deal, which the service checks against the row.
export async function POST(
  request: NextRequest,
  ctx: RouteContext<"/api/enrolments/[id]/price">,
) {
  const viewer = await getCurrentUser();
  if (!viewer) return apiError(401, "unauthenticated", "Sign in to continue.");
  if (!canWriteEnrolment(viewer) && viewer.role !== "sales")
    return forbidden(viewer, request, {
      what: "this enrolment's price",
      resource: "enrolment",
    });

  const ifMatch = readIfMatch(request);
  if (ifMatch === null)
    return apiError(
      428,
      "precondition_required",
      "Reload this enrolment and try again.",
    );

  const parsed = enrolmentPriceSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) return validationError(parsed.error);

  const { id } = await ctx.params;
  const result = await setPricePaid(id, parsed.data, ifMatch, viewer);
  return enrolmentWriteResponse(
    result,
    viewer,
    request,
    "this enrolment's price",
  );
}
