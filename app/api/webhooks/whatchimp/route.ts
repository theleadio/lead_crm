import type { NextRequest } from "next/server";
import { apiError } from "@/lib/api/errors";
import { processWatiEvent, recordWatiEvent } from "@/lib/wati/webhook";
import { verifySignature } from "@/lib/whatchimp/events";

// WhatChimp webhook: https://<host>/api/webhooks/whatchimp, signed with
// WHATCHIMP_WEBHOOK_SECRET (whsec_…). As the WATI one: an event is recorded
// first, then the answer is 200 even if processing failed, because
// `npm run wati:run` (every 5 minutes) tries it again.
export async function POST(request: NextRequest) {
  const secret = (process.env.WHATCHIMP_WEBHOOK_SECRET ?? "").trim();
  if (!secret)
    return apiError(
      503,
      "not_configured",
      "WhatChimp webhook is not configured.",
    );
  const raw = await request.text();
  const id = request.headers.get("webhook-id");
  const signed = verifySignature(
    {
      id,
      timestamp: request.headers.get("webhook-timestamp"),
      signature: request.headers.get("webhook-signature"),
    },
    raw,
    secret,
  );
  if (!id || !signed)
    return apiError(401, "bad_signature", "Signature check failed.");

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return apiError(400, "bad_body", "Not JSON.");
  }
  if (!body || typeof body !== "object" || Array.isArray(body))
    return apiError(400, "bad_body", "Expected one event.");
  const event = body as Record<string, unknown>;
  // WhatChimp's "Send a test": proves the address works, never saved.
  if (event.test === true) return Response.json({ ok: true });

  try {
    await recordWatiEvent(id, event, "whatchimp");
  } catch (e) {
    console.error(
      "whatchimp webhook: could not record event:",
      e instanceof Error ? e.message : String(e),
    );
    return apiError(500, "processing_failed", "Will be retried.");
  }
  try {
    await processWatiEvent(id, "whatchimp");
  } catch (e) {
    // Logged by id only: an event carries a phone number and message text.
    console.error(
      `whatchimp webhook: ${id} not processed:`,
      e instanceof Error ? e.message : String(e),
    );
  }
  return Response.json({ ok: true });
}
