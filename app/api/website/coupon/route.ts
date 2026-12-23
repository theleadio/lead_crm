import type { NextRequest } from "next/server";
import { ipLimited, rateLimitSecret } from "@/lib/public/guard";
import { findPromotion } from "@/lib/payments/promo";
import { missingIp, parseJson, parseVisitor, str } from "@/lib/website/client";
import { readSigned } from "@/lib/website/auth";

export const dynamic = "force-dynamic";

// The order form's "Apply" button, called by the Astro site's server (signed).
// Body: { code, client: { ip } }. Rate-limited per visitor IP, as /api/site/coupon.
export async function POST(req: NextRequest) {
  const auth = await readSigned(req, 2048);
  if (!auth.ok) return auth.res;
  const b = parseJson(auth.body);
  const code = (str(b.code, 40) ?? "").trim();
  if (!code) return Response.json({ error: "invalid" }, { status: 400 });
  if (!rateLimitSecret(process.env))
    return Response.json({ error: "unavailable" }, { status: 503 });
  const v = parseVisitor(b.client);
  const noIp = missingIp(v);
  if (noIp) return noIp;
  if (await ipLimited(process.env, v.ip))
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
