import type { NextRequest } from "next/server";
import { apiError } from "@/lib/sales/api/errors";
import {
  recordResendEvent,
  verifySvixSignature,
  type ResendEvent,
} from "@/lib/sales/email/events";

// POST /api/webhooks/resend: Resend's delivery events (delivered, opened,
// clicked, bounced, complained) for marketing emails, shown as stats on the
// campaign page. Resend signs each call (Svix) with RESEND_WEBHOOK_SECRET, the
// "whsec_..." shown when the webhook is created; nothing else authenticates
// it, so the signature is checked first, against the raw body.
//
// Answers 2xx for anything valid (also events we ignore), so Resend stops
// retrying; 400 for a bad signature or body; 5xx when saving failed, so Resend
// retries. Logs carry the event id only: payloads hold addresses.
export async function POST(request: NextRequest) {
  const secret = (process.env.RESEND_WEBHOOK_SECRET ?? "").trim();
  if (!secret)
    return apiError(503, "not_configured", "Resend webhook is not configured.");

  const raw = await request.text();
  const svixId = request.headers.get("svix-id");
  if (
    !verifySvixSignature(
      raw,
      {
        id: svixId,
        timestamp: request.headers.get("svix-timestamp"),
        signature: request.headers.get("svix-signature"),
      },
      secret,
    )
  )
    return apiError(400, "bad_signature", "Signature check failed.");

  let event: ResendEvent;
  try {
    event = JSON.parse(raw) as ResendEvent;
    if (!event || typeof event !== "object") throw new Error("not an event");
  } catch {
    return apiError(400, "bad_body", "Not a Resend event.");
  }

  try {
    const result = await recordResendEvent(svixId as string, event);
    return Response.json({ received: true, result });
  } catch (e) {
    console.error(
      `resend webhook ${svixId} failed:`,
      e instanceof Error ? e.message : String(e),
    );
    return apiError(500, "processing_failed", "Will be retried.");
  }
}
