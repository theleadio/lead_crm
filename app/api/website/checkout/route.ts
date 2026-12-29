import type { NextRequest } from "next/server";
import { submitOrder } from "@/lib/sales/sites/checkout";
import { readSigned } from "@/lib/website/auth";
import { WEBSITE_HOST } from "@/lib/website/client";
import {
  parseJson,
  missingIp,
  parseVisitor,
  returnOriginFor,
  str,
} from "@/lib/website/client";

export const dynamic = "force-dynamic";

// An order-form submission from a funnel's payment step, forwarded by the Astro
// site's server (signed). Same body as /api/site/checkout plus `client`. The
// class and the thank-you step come from the published pages in the website
// tables; Stripe sends the buyer back to the thank-you page on thelead.io.
export async function POST(req: NextRequest) {
  const auth = await readSigned(req, 24 * 1024);
  if (!auth.ok) return auth.res;
  const b = parseJson(auth.body);
  if (
    typeof b.pageId !== "string" ||
    typeof b.formId !== "string" ||
    typeof b.idempotencyKey !== "string"
  )
    return Response.json({ error: "bad_request" }, { status: 400 });
  const v = parseVisitor(b.client);
  const noIp = missingIp(v);
  if (noIp) return noIp;
  const r = await submitOrder(
    {
      pageId: b.pageId,
      formId: b.formId,
      fullName: str(b.fullName, 200) ?? "",
      email: str(b.email, 320) ?? "",
      phone: str(b.phone, 50) ?? "",
      companyName: str(b.companyName, 200),
      classCode: str(b.classCode, 60),
      answers: b.answers,
      companion: b.companion,
      companions: b.companions,
      pax: b.pax,
      billing: b.billing,
      attending: b.attending,
      consentMarketing: b.consentMarketing === true,
      idempotencyKey: b.idempotencyKey.slice(0, 100),
      captchaToken: str(b.captchaToken, 4000),
      couponCode: str(b.couponCode, 40),
      firstTouch: v.firstTouch,
      lastTouch: v.lastTouch,
      landingUrl: str(b.landingUrl, 2000) ?? "",
      referrer: str(b.referrer, 2000) ?? null,
      fbp: v.fbp,
      userAgent: v.userAgent,
    },
    {
      clientIp: v.ip,
      returnOrigin: returnOriginFor(v.origin),
      host: WEBSITE_HOST,
    },
  );
  switch (r.kind) {
    case "redirect":
      return Response.json({ redirect: r.url });
    case "embedded":
      return Response.json({
        embedded: {
          clientSecret: r.clientSecret,
          publishableKey: r.publishableKey,
          uiMode: r.uiMode,
        },
      });
    case "full":
    case "closed":
    case "already_enrolled":
    case "hrdc_contact":
    case "coupon_invalid":
      return Response.json({ result: r.kind });
    case "invalid":
      return Response.json(
        { error: "invalid", fields: r.fields },
        { status: 400 },
      );
    case "captcha":
      return Response.json({ error: "captcha" }, { status: 400 });
    case "limited":
      return Response.json({ error: "limited" }, { status: 429 });
    case "not_found":
      return Response.json({ error: "not_found" }, { status: 404 });
    default:
      return Response.json(
        { error: "unavailable", whatsapp: r.whatsapp },
        { status: 502 },
      );
  }
}
