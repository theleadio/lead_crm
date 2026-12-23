import type { NextRequest } from "next/server";
import { z } from "zod";
import {
  apiError,
  forbidden,
  readIfMatch,
  validationError,
} from "@/lib/api/errors";
import { getCurrentUser } from "@/lib/auth/current-user";
import type { Viewer } from "@/lib/auth/permissions";
import { bukkuFromEnv } from "@/lib/bukku/client";
import {
  quotationDraft,
  saveBukkuQuotation,
  type QuotationFailure,
} from "@/lib/deals/hrdc-bukku";
import { dealNotFound } from "@/lib/deals/write-response";

// The HRDC quotation in Bukku. GET is what would be made, for Finance to
// check; POST makes it, or takes the one named by `quoteId`.
type Ctx = RouteContext<"/api/deals/[id]/bukku-quotation">;

const bodySchema = z.strictObject({
  quoteId: z.number().int().positive().nullable(),
});

export async function GET(request: NextRequest, ctx: Ctx) {
  const viewer = await getCurrentUser();
  if (!viewer) return apiError(401, "unauthenticated", "Sign in to continue.");
  const r = await quotationDraft((await ctx.params).id, viewer, bukkuFromEnv());
  return r.kind === "ok" ? Response.json(r) : failure(r, viewer, request);
}

export async function POST(request: NextRequest, ctx: Ctx) {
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
  const r = await saveBukkuQuotation(
    (await ctx.params).id,
    parsed.data.quoteId,
    ifMatch,
    viewer,
    bukkuFromEnv(),
  );
  return r.kind === "ok" ? Response.json(r) : failure(r, viewer, request);
}

function failure(r: QuotationFailure, viewer: Viewer, request: NextRequest) {
  switch (r.kind) {
    case "forbidden":
      return forbidden(viewer, request, {
        what: "make quotations",
        resource: "deal",
      });
    case "not_found":
      return dealNotFound();
    case "stale":
      return apiError(
        409,
        "stale_edit",
        "This deal changed meanwhile. Close this, check the deal, then open it again.",
      );
    case "invalid":
      return apiError(422, "invalid", r.message);
    case "not_configured":
      return apiError(503, "not_configured", "Bukku isn't set up.");
    case "refused":
      return apiError(
        502,
        "refused",
        "Bukku didn't accept it, so no quotation was made. Make it in Bukku and upload the PDF.",
      );
    case "no_answer":
      return apiError(
        504,
        "no_answer",
        "Bukku didn't answer. Close this and open it again: if the quotation was made, it is in the list there. Pick it instead of creating another.",
      );
  }
}
