import type { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, readIfMatch, validationError } from "@/lib/api/errors";
import { getCurrentUser } from "@/lib/auth/current-user";
import { setHrdcTick } from "@/lib/deals/hrdc-ticks";
import { dealWriteResponse } from "@/lib/deals/write-response";

const bodySchema = z.strictObject({
  tick: z.enum(["jd14", "claimed"]),
  on: z.boolean(),
});

// POST /api/deals/:id/hrdc: the "JD14 received" and "HRDC claim submitted"
// ticks. Money in goes through POST /api/deals/:id/stage.
export async function POST(
  request: NextRequest,
  ctx: RouteContext<"/api/deals/[id]/hrdc">,
) {
  const viewer = await getCurrentUser();
  if (!viewer) return apiError(401, "unauthenticated", "Sign in to continue.");
  const ifMatch = readIfMatch(request);
  if (ifMatch === null)
    return apiError(
      428,
      "precondition_required",
      "Reload this deal and try again.",
    );
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error);

  const { id } = await ctx.params;
  const { tick, on } = parsed.data;
  return dealWriteResponse(
    await setHrdcTick(id, tick, on, ifMatch, viewer),
    viewer,
    request,
  );
}
