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
import { setSheetPayment } from "@/lib/enrolments/service";
import { SHEET_PAYMENTS } from "@/lib/enrolments/types";
import { enrolmentWriteResponse } from "@/lib/enrolments/write-response";

// POST /api/enrolments/:id/sheet-payment: what the sign-up sheet says about
// the money (22 Dec 2026). Not a payment record: no revenue, no event.
const bodySchema = z.object({
  sheetPayment: z.enum(SHEET_PAYMENTS).nullable(),
});

export async function POST(
  request: NextRequest,
  ctx: RouteContext<"/api/enrolments/[id]/sheet-payment">,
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
  const result = await setSheetPayment(
    id,
    parsed.data.sheetPayment,
    ifMatch,
    viewer,
  );
  return enrolmentWriteResponse(result, viewer, request, "change enrolments");
}
