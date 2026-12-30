import type { NextRequest } from "next/server";
import { submitForm } from "@/lib/sales/sites/forms";
import { readSigned } from "@/lib/website/auth";
import { WEBSITE_HOST } from "@/lib/website/client";
import { websitePath } from "@/lib/sales/sites/host";
import { missingIp, parseJson, parseVisitor, str } from "@/lib/website/client";

export const dynamic = "force-dynamic";

// A LEAD form submission, forwarded by the Astro site's server (signed). The
// body is the browser's /api/site/form payload plus `client` (visitor IP,
// cookies, user agent); the form's settings are read from the published page in
// the website tables, never from the body. Same answers as /api/site/form.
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
  const r = await submitForm(
    {
      pageId: b.pageId,
      formId: b.formId,
      fullName: str(b.fullName, 200) ?? "",
      email: str(b.email, 320) ?? "",
      phone: str(b.phone, 50) ?? "",
      companyName: str(b.companyName, 200),
      jobTitle: str(b.jobTitle, 200),
      message: str(b.message, 5000),
      answers: b.answers,
      consentMarketing: b.consentMarketing === true,
      idempotencyKey: b.idempotencyKey.slice(0, 100),
      captchaToken: str(b.captchaToken, 4000),
      firstTouch: v.firstTouch,
      lastTouch: v.lastTouch,
      landingUrl: str(b.landingUrl, 2000) ?? "",
      referrer: str(b.referrer, 2000) ?? null,
      fbp: v.fbp,
      userAgent: v.userAgent,
    },
    { clientIp: v.ip, host: WEBSITE_HOST },
  );
  switch (r.kind) {
    case "ok":
      return Response.json({
        after:
          r.after.kind === "step"
            ? { ...r.after, path: websitePath(r.after.path) }
            : r.after,
      });
    case "invalid":
      return Response.json(
        { error: "invalid", fields: r.fields },
        { status: 400 },
      );
    case "captcha":
      return Response.json({ error: "captcha" }, { status: 400 });
    case "limited":
      return Response.json({ error: "limited" }, { status: 429 });
    // A refusal, so no thank-you page and no browser Lead event.
    case "already_registered":
      return Response.json(
        { error: "already_registered", message: r.message },
        { status: 409 },
      );
    case "not_found":
      return Response.json({ error: "not_found" }, { status: 404 });
    default:
      return Response.json(
        { error: "unavailable", whatsapp: r.whatsapp },
        { status: 502 },
      );
  }
}
