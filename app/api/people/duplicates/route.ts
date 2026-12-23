import type { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth/current-user";
import { apiError, forbidden } from "@/lib/api/errors";
import {
  listAutoMergePairs,
  mergeAutoPairs,
} from "@/lib/people/duplicate-bulk";

// GET: a dry run, nothing changes. POST: merges one batch. super_admin only,
// and a merge cannot be undone.
export async function GET(request: NextRequest) {
  const viewer = await getCurrentUser();
  if (!viewer) return apiError(401, "unauthenticated", "Sign in to continue.");
  if (viewer.role !== "super_admin")
    return forbidden(viewer, request, {
      what: "merge people",
      resource: "person",
    });
  return Response.json(await listAutoMergePairs(15));
}

export async function POST(request: NextRequest) {
  const viewer = await getCurrentUser();
  if (!viewer) return apiError(401, "unauthenticated", "Sign in to continue.");
  if (viewer.role !== "super_admin")
    return forbidden(viewer, request, {
      what: "merge people",
      resource: "person",
    });
  const body = await request.json().catch(() => null);
  if (body?.confirm !== true)
    return apiError(
      400,
      "validation_failed",
      "Send { confirm: true } to merge.",
    );
  return Response.json(await mergeAutoPairs(viewer));
}
