// The host the visitor sees: used as the landing page host in attribution and
// as the default place Stripe returns to.
export const WEBSITE_HOST = "thelead.io";

// What Astro's server passes along about the visitor, inside the signed body:
// the browser never talks to /api/website/* itself, so the CRM cannot read the
// visitor's IP, cookies or headers from the request.
export type VisitorInfo = {
  ip: string | null;
  userAgent?: string;
  firstTouch?: string; // value of the lead_first_touch cookie
  lastTouch?: string; // value of the lead_last_touch cookie
  fbp?: string; // value of the _fbp cookie
  origin?: string; // the page's origin, e.g. https://thelead.io
};

const str = (v: unknown, max: number): string | undefined =>
  typeof v === "string" ? v.slice(0, max) : undefined;

export function parseVisitor(v: unknown): VisitorInfo {
  const o = v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  return {
    ip: str(o.ip, 64) ?? null,
    userAgent: str(o.userAgent, 500),
    firstTouch: str(o.firstTouch, 2000),
    lastTouch: str(o.lastTouch, 2000),
    fbp: str(o.fbp, 200),
    origin: str(o.origin, 200),
  };
}

// The origins a thank-you return URL may use. Anything else falls back to the
// website's own address, so a caller can not send a buyer to another site.
export function returnOriginFor(
  origin: string | undefined,
  env: Record<string, string | undefined> = process.env,
): string {
  const site = (env.PUBLIC_WEBSITE_URL ?? "https://thelead.io").replace(
    /\/$/,
    "",
  );
  const allowed = new Set([
    site,
    ...(env.PUBLIC_ALLOWED_ORIGINS ?? "")
      .split(",")
      .map((x) => x.trim().replace(/\/$/, ""))
      .filter(Boolean),
  ]);
  const o = origin?.replace(/\/$/, "");
  return o && allowed.has(o) ? o : site;
}

export function parseJson(text: string): Record<string, unknown> {
  try {
    const j = JSON.parse(text);
    return j && typeof j === "object" && !Array.isArray(j)
      ? (j as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

// Rate limits are per visitor IP. A call with no IP would put every visitor in
// one shared bucket, so the routes that rate-limit refuse it with 400 and a
// fault on the website's side shows at once.
export const missingIp = (v: VisitorInfo): Response | null =>
  v.ip ? null : Response.json({ error: "client_ip_required" }, { status: 400 });

export { str };
