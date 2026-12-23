import type { NextRequest } from "next/server";
import { apiError, forbidden } from "@/lib/api/errors";
import { getCurrentUser } from "@/lib/auth/current-user";
import { canWriteBrochure } from "@/lib/auth/permissions";
import {
  brochureKey,
  brochurePrefix,
  saveBrochure,
} from "@/lib/classes/brochure";
import { finishUpload, openFile, startUpload } from "@/lib/uploads/pdf-routes";

// The brochure PDF on a class, sent with the HRDC grant emails for it.
type Ctx = RouteContext<"/api/classes/[id]/brochure">;
const WHAT = { what: "edit classes", resource: "class" } as const;
const signIn = () => apiError(401, "unauthenticated", "Sign in to continue.");

export async function PUT(request: NextRequest, ctx: Ctx) {
  const viewer = await getCurrentUser();
  if (!viewer) return signIn();
  if (!canWriteBrochure(viewer)) return forbidden(viewer, request, WHAT);
  return startUpload(brochurePrefix((await ctx.params).id));
}

export async function POST(request: NextRequest, ctx: Ctx) {
  const viewer = await getCurrentUser();
  if (!viewer) return signIn();
  const { id } = await ctx.params;
  return finishUpload(request, viewer, WHAT, (key) =>
    saveBrochure(id, key, viewer),
  );
}

// Every signed-in role reads classes (§6 course/class row).
export async function GET(_request: NextRequest, ctx: Ctx) {
  const viewer = await getCurrentUser();
  if (!viewer) return signIn();
  return openFile(await brochureKey((await ctx.params).id));
}
