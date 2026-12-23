import type { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth/current-user";
import { apiError } from "@/lib/api/errors";
import { runTick, sameOrigin, tickEnabled } from "@/lib/jobs/tick";

// POST /api/jobs/tick: an open CRM page asks the server to start the wati and
// sales-jobs workflows if they are overdue (see lib/jobs/tick.ts). Any signed-in
// user; no secret reaches the browser. Never fails the page: errors answer 200
// with ok:false.
export async function POST(request: NextRequest) {
  const viewer = await getCurrentUser();
  if (!viewer) return apiError(401, "unauthenticated", "Sign in to continue.");
  if (!sameOrigin(request.headers.get("origin"), request.headers.get("host")))
    return apiError(403, "forbidden", "Wrong origin.");
  if (!tickEnabled(process.env))
    return Response.json({ ok: true, enabled: false });
  try {
    const r = await runTick(process.env);
    return Response.json({ ok: true, ...r });
  } catch {
    return Response.json({ ok: false });
  }
}
