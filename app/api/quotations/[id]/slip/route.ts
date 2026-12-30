import { getCurrentUser } from "@/lib/auth/current-user";
import { apiError } from "@/lib/api/errors";
import { slipKey } from "@/lib/quotations/service";
import { signRead } from "@/lib/uploads/signer";

// A company's transfer slip, for those who may read payments. Downloaded, not
// shown, because a customer made the file.
export async function GET(
  _request: Request,
  { params }: RouteContext<"/api/quotations/[id]/slip">,
) {
  const user = await getCurrentUser();
  if (!user) return apiError(401, "unauthorized", "Sign in first.");
  const key = await slipKey((await params).id, user);
  if (!key) return apiError(404, "not_found", "No slip.");
  return Response.redirect(await signRead(key, { download: true }));
}
