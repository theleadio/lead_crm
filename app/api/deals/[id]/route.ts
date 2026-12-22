import type { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth/current-user";
import { permissionFor } from "@/lib/auth/permissions";
import {
  apiError,
  forbidden,
  readIfMatch,
  validationError,
} from "@/lib/api/errors";
import { getDealDetail, updateDeal } from "@/lib/deals/detail-service";
import { dealNotFound, dealWriteResponse } from "@/lib/deals/write-response";
import { dealUpdateSchema } from "@/lib/validation/deal";

// GET /api/deals/:id — spec §7.1 / §9.6 detail.
export async function GET(
  request: NextRequest,
  ctx: RouteContext<"/api/deals/[id]">,
) {
  const viewer = await getCurrentUser();
  if (!viewer) return apiError(401, "unauthenticated", "Sign in to continue.");
  if (!permissionFor(viewer, "deal", "read").allowed)
    return forbidden(viewer, request, { what: "deals", resource: "deal" });

  const { id } = await ctx.params;
  const result = await getDealDetail(id, viewer);
  if (result.kind === "not_found") return dealNotFound();
  if (result.kind === "forbidden")
    return forbidden(viewer, request, {
      what: "this deal",
      resource: "deal",
    });
  return Response.json(result.deal);
}

// PATCH /api/deals/:id — spec §7 partial update with the If-Match stale-edit
// check. Never writes stage: that stays with POST /api/deals/:id/stage.
export async function PATCH(
  request: NextRequest,
  ctx: RouteContext<"/api/deals/[id]">,
) {
  const viewer = await getCurrentUser();
  if (!viewer) return apiError(401, "unauthenticated", "Sign in to continue.");

  // §7 (v1.7): If-Match is the integer row version from the GET.
  // If-Match, or X-Row-Version on the live site (lib/api/version-headers.ts).
  const ifMatch = readIfMatch(request);
  if (ifMatch === null)
    return apiError(
      428,
      "precondition_required",
      "Reload this deal and try again.",
    );

  const parsed = dealUpdateSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) return validationError(parsed.error);

  const { id } = await ctx.params;
  return dealWriteResponse(
    await updateDeal(id, parsed.data, ifMatch, viewer),
    viewer,
    request,
  );
}
