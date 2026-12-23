import type { NextRequest } from "next/server";
import { apiError, forbidden } from "@/lib/api/errors";
import { getCurrentUser } from "@/lib/auth/current-user";
import { canWriteDealIn } from "@/lib/auth/permissions";
import {
  quotationKey,
  quotationPrefix,
  saveQuotation,
} from "@/lib/deals/hrdc-files";
import { finishUpload, openFile, startUpload } from "@/lib/uploads/pdf-routes";

// The quotation PDF on an HRDC deal. PUT starts an upload, POST checks and
// saves it, GET opens it.
type Ctx = RouteContext<"/api/deals/[id]/quotation">;
const WHAT = { what: "edit HRDC deals", resource: "deal" } as const;
const signIn = () => apiError(401, "unauthenticated", "Sign in to continue.");

export async function PUT(request: NextRequest, ctx: Ctx) {
  const viewer = await getCurrentUser();
  if (!viewer) return signIn();
  if (!canWriteDealIn(viewer, "corporate"))
    return forbidden(viewer, request, WHAT);
  return startUpload(quotationPrefix((await ctx.params).id));
}

export async function POST(request: NextRequest, ctx: Ctx) {
  const viewer = await getCurrentUser();
  if (!viewer) return signIn();
  const { id } = await ctx.params;
  return finishUpload(request, viewer, WHAT, (key) =>
    saveQuotation(id, key, viewer),
  );
}

export async function GET(_request: NextRequest, ctx: Ctx) {
  const viewer = await getCurrentUser();
  if (!viewer) return signIn();
  return openFile(await quotationKey((await ctx.params).id, viewer));
}
