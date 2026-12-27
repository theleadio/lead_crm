import { apiError } from "@/lib/api/errors";
import { getCurrentUser } from "@/lib/auth/current-user";
import { mayUseInbox } from "@/lib/inbox/service";
import { watiFromEnv } from "@/lib/wati/client";
import { approvedTemplates } from "@/lib/wati/templates";

// GET /api/inbox/templates — the approved WhatsApp templates WATI holds, for
// the inbox's template box. Read when staff open the box and kept for five
// minutes by the server, so WATI is asked rarely. Wording only, no customers.
export async function GET() {
  const viewer = await getCurrentUser();
  if (!viewer) return apiError(401, "unauthenticated", "Sign in to continue.");
  if (!(await mayUseInbox(viewer)))
    return apiError(403, "forbidden", "You can't use the inbox.");
  const wati = watiFromEnv();
  if (!wati)
    return apiError(503, "not_configured", "WhatsApp sending isn't set up.");
  try {
    return Response.json(
      { templates: await approvedTemplates(wati) },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return apiError(
      502,
      "wati_unavailable",
      "Couldn't load WATI's templates. Try again in a minute.",
    );
  }
}
