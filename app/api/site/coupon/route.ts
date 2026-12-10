import type { NextRequest } from "next/server";
import { ipLimited, rateLimitSecret } from "@/lib/public/guard";
import { findPromotion } from "@/lib/payments/promo";
import { isSiteApiHost, requestHost } from "@/lib/sales/sites/host";
import { readCapped } from "@/lib/sales/sites/public-request";
import { clientIp, fromPublicOrigin } from "@/lib/sales/sites/stats";

export const dynamic = "force-dynamic";

// The order form's "Apply" button: is this code good, and what does it take
// off? Only a preview; the checkout asks Stripe again and Stripe has the last
// word. Shares the per-IP limit of the lead routes so codes can't be guessed.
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
  let code = "";
  try {
    const text = await readCapped(req, 1024);
    if (text === null)
      return new Response("Payload too large", { status: 413 });
    const j = JSON.parse(text);
    if (j && typeof j === "object" && typeof j.code === "string")
      code = j.code.trim().slice(0, 40);
  } catch {}
  if (!code) return Response.json({ error: "invalid" }, { status: 400 });
  if (!rateLimitSecret(process.env))
    return Response.json({ error: "unavailable" }, { status: 503 });
  if (await ipLimited(process.env, clientIp(req.headers)))
    return Response.json({ error: "limited" }, { status: 429 });
  const p = await findPromotion(process.env, code);
  if (p === "error")
    return Response.json({ error: "unavailable" }, { status: 502 });
  if (!p) return Response.json({ error: "invalid" }, { status: 404 });
  return Response.json({
    percentOff: p.percentOff,
    amountOffSen: p.amountOffSen,
  });
}
