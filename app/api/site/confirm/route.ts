import type { NextRequest } from "next/server";
import { ipLimited, rateLimitSecret } from "@/lib/public/guard";
import { secretKey } from "@/lib/payments/checkout";
import {
  SESSION_ID,
  confirmSessionId,
} from "@/lib/sales/payments/stripe-reconcile";
import { isSiteApiHost, requestHost } from "@/lib/sales/sites/host";
import { readCapped } from "@/lib/sales/sites/public-request";
import { clientIp, fromPublicOrigin } from "@/lib/sales/sites/stats";

export const dynamic = "force-dynamic";

// POST /api/site/confirm { sessionId } — called by the thank-you page when
// Stripe sends the buyer back with ?session_id=cs_… . It does the webhook's
// job from the buyer's side: ask Stripe (secret key) whether the session is
// paid and, if so, record the payment and confirm the seat. The id is only a
// lookup key; nothing the visitor sends is believed. Safe to call twice (the
// payment is unique per session) and answers only paid / pending / unknown.
export async function POST(req: NextRequest) {
  if (!isSiteApiHost(requestHost(req.headers, process.env), process.env))
    return new Response("Not found", { status: 404 });
  if (
    !fromPublicOrigin(
      req.headers.get("origin"),
      req.headers.get("referer"),
      process.env,
    )
  )
    return new Response("Forbidden", { status: 403 });
  let sessionId = "";
  try {
    const text = await readCapped(req, 1024);
    if (text === null)
      return new Response("Payload too large", { status: 413 });
    const j = JSON.parse(text);
    if (j && typeof j === "object" && typeof j.sessionId === "string")
      sessionId = j.sessionId.trim();
  } catch {}
  if (!SESSION_ID.test(sessionId))
    return Response.json({ error: "invalid" }, { status: 400 });
  const key = secretKey(process.env);
  if (!key || !rateLimitSecret(process.env))
    return Response.json({ error: "unavailable" }, { status: 503 });
  if (await ipLimited(process.env, clientIp(req.headers)))
    return Response.json({ error: "limited" }, { status: 429 });
  try {
    const o = await confirmSessionId(sessionId, key);
    return Response.json({
      status: o.status === "confirmed" ? "paid" : o.status,
    });
  } catch (e) {
    console.error(
      `site confirm ${sessionId} failed:`,
      e instanceof Error ? e.message : String(e),
    );
    return Response.json({ error: "failed" }, { status: 500 });
  }
}
