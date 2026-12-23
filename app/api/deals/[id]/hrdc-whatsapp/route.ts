import type { NextRequest } from "next/server";
import { apiError, forbidden } from "@/lib/api/errors";
import { getCurrentUser } from "@/lib/auth/current-user";
import { sendHrdcWhatsApp } from "@/lib/deals/hrdc-send";
import { dealNotFound } from "@/lib/deals/write-response";
import { watiFromEnv } from "@/lib/wati/send";

// POST /api/deals/:id/hrdc-whatsapp: the short reminder that the grant email
// is waiting, as an approved WhatsApp template.
export async function POST(
  request: NextRequest,
  ctx: RouteContext<"/api/deals/[id]/hrdc-whatsapp">,
) {
  const viewer = await getCurrentUser();
  if (!viewer) return apiError(401, "unauthenticated", "Sign in to continue.");
  const wati = watiFromEnv();
  if (!wati)
    return apiError(503, "not_configured", "WhatsApp sending isn't set up.");
  const r = await sendHrdcWhatsApp((await ctx.params).id, viewer, wati);
  switch (r.kind) {
    case "sent":
      return Response.json({ ok: true });
    case "forbidden":
      return forbidden(viewer, request, {
        what: "send HRDC messages",
        resource: "deal",
      });
    case "not_found":
      return dealNotFound();
    case "invalid":
      return apiError(422, "invalid", r.message);
    case "busy":
      return apiError(
        429,
        "busy",
        "WhatsApp is busy, so it wasn't sent. Try again in a minute.",
      );
    case "send_failed":
      return apiError(
        422,
        "send_failed",
        "WATI refused the message. Check that the template hrdc_grant_reminder is approved, and the phone number.",
      );
    case "unknown":
      return apiError(
        502,
        "unknown",
        "WhatsApp gave no clear answer. Check WATI before sending again.",
      );
  }
}
