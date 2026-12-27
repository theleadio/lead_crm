import { apiError } from "@/lib/api/errors";
import { getCurrentUser } from "@/lib/auth/current-user";
import { inboxStamp } from "@/lib/inbox/pulse";
import { mayUseInbox } from "@/lib/inbox/service";

// GET /api/inbox/pulse — the time of the newest message the viewer may see.
// The open inbox asks this every 15 seconds and reloads its data when the
// answer changes. One small query, no body, never cached.
export async function GET() {
  const viewer = await getCurrentUser();
  if (!viewer) return apiError(401, "unauthenticated", "Sign in to continue.");
  if (!(await mayUseInbox(viewer)))
    return apiError(403, "forbidden", "You can't use the inbox.");
  return Response.json(
    { stamp: await inboxStamp(viewer) },
    { headers: { "Cache-Control": "no-store" } },
  );
}
