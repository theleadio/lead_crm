import { after, type NextRequest } from "next/server";
import { bukkuConfig, runBukku } from "@/lib/payments/bukku";
import { apiError } from "@/lib/sales/api/errors";
import {
  processStripeEvent,
  verifyStripeSignature,
  type StripeEvent,
} from "@/lib/sales/payments/stripe-webhook";

// POST /api/webhooks/stripe — §11.3, the §15.2 go-live gate. Stripe signs
// every delivery with STRIPE_WEBHOOK_SECRET; nothing else authenticates it,
// so the signature is checked
// first, against the raw body (it must not be re-serialised before checking).
// Lives in lead_sales (decided 4 Nov, evening).
//
// Answers: 2xx when the event is handled, ignored or already seen, so Stripe
// stops sending it; 400 for a bad signature or body; 5xx when processing
// failed, so Stripe retries later (`integration_event` lets the retry run).
// Logs carry the event id and error message only, never the payload: it holds
// the customer's name and email.
export async function POST(request: NextRequest) {
  const webhookSecret = (process.env.STRIPE_WEBHOOK_SECRET ?? "").trim();
  if (!webhookSecret)
    return apiError(503, "not_configured", "Stripe webhook is not configured.");

  const raw = await request.text();
  const header = request.headers.get("stripe-signature");
  if (!verifyStripeSignature(raw, header, webhookSecret)) {
    // Why a delivery was refused, so a wrong secret (header present, no match)
    // can be told from a call that is not Stripe's (no header). No payload and
    // no secret in the log.
    console.error(
      `stripe webhook refused: ${header ? "signature does not match STRIPE_WEBHOOK_SECRET (wrong endpoint secret, or an old/other-mode endpoint)" : "no Stripe-Signature header"}`,
    );
    return apiError(400, "bad_signature", "Signature check failed.");
  }

  let event: StripeEvent;
  try {
    event = JSON.parse(raw) as StripeEvent;
    if (!event?.id || !event.type || !event.data?.object)
      throw new Error("not an event");
  } catch {
    return apiError(400, "bad_body", "Not a Stripe event.");
  }

  try {
    const result = await processStripeEvent(event, {
      secretKey: (process.env.STRIPE_SECRET_KEY ?? "").trim() || null,
    });
    // Off until the BUKKU_* settings are set. After the answer, so Stripe is
    // never kept waiting; each run also retries what is still waiting.
    if (result.kind === "recorded" && bukkuConfig(process.env))
      after(async () => {
        try {
          const r = await runBukku(process.env, undefined, { limit: 5 });
          console.log(`bukku: ${JSON.stringify(r)}`);
        } catch (e) {
          console.error(`bukku: ${e instanceof Error ? e.message : String(e)}`);
        }
      });
    return Response.json({ received: true, result: result.kind });
  } catch (e) {
    console.error(
      `stripe webhook ${event.id} (${event.type}) failed:`,
      e instanceof Error ? e.message : String(e),
    );
    return apiError(500, "processing_failed", "Will be retried.");
  }
}
