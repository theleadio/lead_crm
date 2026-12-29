import type { NextRequest } from "next/server";
import { submitOrder } from "@/lib/sales/sites/checkout";
import { isSiteApiHost, requestHost } from "@/lib/sales/sites/host";
import { readCapped } from "@/lib/sales/sites/public-request";
import {
  clientIp,
  fromPublicOrigin,
  returnOrigin,
} from "@/lib/sales/sites/stats";

export const dynamic = "force-dynamic";

const value = (v: number | undefined) => (v === undefined ? {} : { value: v });

const str = (v: unknown, max: number) =>
  typeof v === "string" ? v.slice(0, max) : undefined;

// An order-form submission from a funnel's Payment Form step. POST JSON; the
// class and return URL come from the published site, not from the body.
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
  let b: Record<string, unknown> = {};
  try {
    const text = await readCapped(req, 16 * 1024);
    if (text === null)
      return new Response("Payload too large", { status: 413 });
    const j = JSON.parse(text);
    if (j && typeof j === "object") b = j;
  } catch {}
  if (
    typeof b.pageId !== "string" ||
    typeof b.formId !== "string" ||
    typeof b.idempotencyKey !== "string"
  ) {
    return Response.json({ error: "bad_request" }, { status: 400 });
  }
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
      firstTouch: req.cookies.get("lead_first_touch")?.value,
      lastTouch: req.cookies.get("lead_last_touch")?.value,
      landingUrl: str(b.landingUrl, 2000) ?? "",
      referrer: str(b.referrer, 2000) ?? null,
      fbp: req.cookies.get("_fbp")?.value,
      userAgent: req.headers.get("user-agent") ?? undefined,
    },
    {
      clientIp: clientIp(req.headers),
      returnOrigin: returnOrigin(
        req.headers.get("origin"),
        req.headers.get("referer"),
        process.env,
      ),
    },
  );
  switch (r.kind) {
    case "redirect":
      return Response.json({ redirect: r.url, ...value(r.valueMyr) });
    case "embedded":
      return Response.json({
        embedded: {
          clientSecret: r.clientSecret,
          publishableKey: r.publishableKey,
          uiMode: r.uiMode,
        },
        ...value(r.valueMyr),
      });
    case "full":
    case "closed":
    case "already_enrolled":
    case "hrdc_contact":
    case "coupon_invalid":
      return Response.json({ result: r.kind }); // the runtime shows the matching message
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
