import type { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, validationError } from "@/lib/api/errors";
import { getCurrentUser } from "@/lib/auth/current-user";
import { settleRequest } from "@/lib/deals/hrdc-request";
import { dealWriteResponse } from "@/lib/deals/write-response";

const bodySchema = z.strictObject({ done: z.array(z.uuid()).max(1000) });

// POST /api/deals/:id/hrdc-request: people from the website's HRDC form that
// Finance has saved or removed. No If-Match: each person is named by their own
// key, so doing it twice changes nothing.
export async function POST(
  request: NextRequest,
  ctx: RouteContext<"/api/deals/[id]/hrdc-request">,
) {
  const viewer = await getCurrentUser();
  if (!viewer) return apiError(401, "unauthenticated", "Sign in to continue.");
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error);
  const { id } = await ctx.params;
  return dealWriteResponse(
    await settleRequest(id, parsed.data.done, viewer),
    viewer,
    request,
  );
}
