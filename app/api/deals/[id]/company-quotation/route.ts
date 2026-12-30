import type { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth/current-user";
import { apiError, forbidden } from "@/lib/api/errors";
import { isUuid } from "@/lib/people/service";
import { openQuotations } from "@/lib/quotations/lost";
import { canSeeQuotations } from "@/lib/quotations/service";

// The unpaid company quotations on a deal, for the Lost box to name.
export async function GET(
  request: NextRequest,
  ctx: RouteContext<"/api/deals/[id]/company-quotation">,
) {
  const viewer = await getCurrentUser();
  if (!viewer) return apiError(401, "unauthenticated", "Sign in to continue.");
  if (!canSeeQuotations(viewer))
    return forbidden(viewer, request, { what: "see deals", resource: "deal" });
  const { id } = await ctx.params;
  const open = isUuid(id) ? await openQuotations(id) : [];
  return Response.json({ data: open.map((q) => ({ number: q.number })) });
}
