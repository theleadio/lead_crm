import type { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth/current-user";
import { permissionFor } from "@/lib/auth/permissions";
import { apiError, forbidden } from "@/lib/api/errors";
import { findPhoneMatch } from "@/lib/people/service";

// GET /api/people/phone-match?phone= — who already has this phone, and whether
// that record is a bare WhatsApp contact. Read-only.
export async function GET(request: NextRequest) {
  const viewer = await getCurrentUser();
  if (!viewer) return apiError(401, "unauthenticated", "Sign in to continue.");
  if (!permissionFor(viewer, "person", "read").allowed)
    return forbidden(viewer, request, { what: "people", resource: "person" });
  const phone = request.nextUrl.searchParams.get("phone")?.slice(0, 40) ?? "";
  return Response.json({ match: phone ? await findPhoneMatch(phone) : null });
}
