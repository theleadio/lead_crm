import { db } from "../sql.ts";
import { trimUrl } from "../crm/attribution.ts";
import { fbcFrom, queueCapi } from "./capi.ts";
import { isValidEmail } from "../../format/email.ts";
import { checkAnswers, withAnswers } from "./answers.ts";
import { crmRegister, type CrmRegisterInput } from "./crm-api.ts";
import { PUBLIC_HOST, websitePath } from "./host.ts";
import { orderClassCodes, pairPriceFor, siteSettingsSchema } from "./model.ts";
import { publishedOrderBlock } from "./order-block.ts";
import { landingAndAttribution, whatsappFallback } from "./public-request.ts";
import { isUuid } from "./stats.ts";

export type OrderRaw = {
  pageId: string;
  formId: string;
  fullName: string;
  email: string;
  phone: string;
  companyName?: string;
  classCode?: string;
  answers?: unknown;
  // Second participant of a two-person ticket; checked against the page's own settings.
  companion?: unknown;
  // 1 or 2 people on an intake that offers a 2-pax price (default 1).
  pax?: unknown;
  consentMarketing: boolean;
  idempotencyKey: string;
  captchaToken?: string;
  couponCode?: string;
  firstTouch?: string;
  lastTouch?: string;
  landingUrl: string;
  referrer: string | null;
  fbp?: string;
  userAgent?: string;
};

// valueMyr: the order's amount before any coupon, for the page's
// InitiateCheckout (absent when the CRM did not say).
export type OrderResult =
  | { kind: "redirect"; url: string; valueMyr?: number }
  | {
      kind: "embedded";
      clientSecret: string;
      publishableKey: string;
      uiMode: "embedded_page" | "embedded";
      valueMyr?: number;
    }
  | { kind: "full" }
  | { kind: "closed" }
  | { kind: "already_enrolled" }
  | { kind: "hrdc_contact" }
  | { kind: "coupon_invalid" }
  | { kind: "invalid"; fields: Record<string, string> }
  | { kind: "limited" }
  | { kind: "captcha" }
  | { kind: "not_found" }
  | { kind: "error"; whatsapp: string | null };

// Asks lead_crm for a Stripe Checkout URL. The classes on offer come from the
// PUBLISHED checkout page's order element and the return URL is the site's own
// thank-you step. A multi-intake block lets the visitor pick, but only among
// the block's own classes; anything else is refused.
export async function submitOrder(
  raw: OrderRaw,
  ctx: {
    clientIp: string | null;
    returnOrigin?: string;
    crm?: typeof crmRegister;
    host?: string;
  },
): Promise<OrderResult> {
  if (!isUuid(raw.pageId)) return { kind: "not_found" };
  if (!/^[A-Za-z0-9_.:-]{8,100}$/.test(raw.idempotencyKey))
    return { kind: "invalid", fields: { idempotencyKey: "invalid" } };
  const block = await publishedOrderBlock(raw.pageId, raw.formId);
  if (!block) return { kind: "not_found" };
  const page = {
    path: block.path,
    site_id: block.siteId,
    settings: block.siteSettings,
  };
  const o = block.order;
  const offered = orderClassCodes(o);
  let classCode = offered[0];
  if (offered.length > 1) {
    classCode = (raw.classCode ?? "").trim();
    if (!offered.includes(classCode))
      return {
        kind: "invalid",
        fields: { classCode: classCode ? "invalid" : "required" },
      };
  }
  const answers = checkAnswers(o.custom, raw.answers);
  if (!answers.ok) return { kind: "invalid", fields: answers.fields };
  // A two-person ticket needs the second participant before anyone pays. One
  // price covers both; the details travel with the registration so staff see
  // both people, and are never taken from a ticket the page does not mark as 2.
  // A 2-pax choice is the same: the visitor asks for 2, the page must offer a
  // 2-pax price for this intake, and the CRM reads that price from the page.
  const pair = pairPriceFor(o, classCode);
  const pax = raw.pax === 2 || raw.pax === "2" ? 2 : 1;
  if (pax === 2 && !pair)
    return { kind: "invalid", fields: { pax: "invalid" } };
  const pairTicket = pax === 2 && pair !== null;
  const seats =
    o.seats?.[offered.indexOf(classCode)] === 2 || pairTicket ? 2 : 1;
  const companion =
    seats === 2 ? checkCompanion(raw.companion, raw.email) : null;
  if (companion && !companion.ok)
    return { kind: "invalid", fields: companion.fields };
  const [thanks] = await db()`
    SELECT path FROM sales.site_page WHERE site_id = ${page.site_id} AND kind = 'thank_you' AND active_version_id IS NOT NULL
    ORDER BY position LIMIT 1`;
  if (!thanks) return { kind: "not_found" };
  const site = siteSettingsSchema.safeParse(page.settings);

  const { landing, q, attribution } = landingAndAttribution(
    page.path,
    raw,
    ctx.host,
  );
  const input: CrmRegisterInput = {
    idempotencyKey: raw.idempotencyKey,
    formName: `order:${classCode}`,
    fullName: raw.fullName,
    email: raw.email,
    phone: raw.phone,
    companyName: o.askCompany ? raw.companyName : undefined,
    classCode,
    message: withAnswers(undefined, [
      ...answers.lines,
      ...(companion?.ok ? companion.lines : []),
    ]),
    hrdcIntended: answers.hrdc || undefined,
    consentMarketing: raw.consentMarketing,
    captchaToken: raw.captchaToken,
    couponCode:
      o.coupon && raw.couponCode?.trim() ? raw.couponCode.trim() : undefined,
    returnUrl: `${ctx.returnOrigin ?? `https://${ctx.host ?? PUBLIC_HOST}`}${ctx.returnOrigin ? websitePath(thanks.path) : thanks.path}`,
    embedded: true,
    ...(companion?.ok ? { companion: companion.person } : {}),
    ...(pairTicket
      ? { pairTicket: { pageId: raw.pageId, formId: raw.formId } }
      : {}),
    attribution,
  };
  const r = await (ctx.crm ?? crmRegister)(input, { clientIp: ctx.clientIp });
  if (r.kind === "error")
    return { kind: "error", whatsapp: whatsappFallback(page.settings) };
  if (r.kind === "companion_unavailable")
    return {
      kind: "invalid",
      fields: { companionEmail: "already_registered" },
    };
  if (r.kind !== "checkout" && r.kind !== "embedded") return r;

  if (site.success && site.data.capi) {
    const fbclid = q.get("fbclid");
    const now = new Date();
    try {
      await queueCapi("InitiateCheckout", {
        eventId: `checkout:${raw.idempotencyKey}`,
        eventTime: now,
        sourceUrl: trimUrl(landing.href) ?? landing.href,
        fbc: fbclid ? fbcFrom(fbclid, now.getTime()) : undefined,
        fbp: raw.fbp,
        email: raw.email,
        phone: raw.phone,
        consent: raw.consentMarketing,
        clientIp: ctx.clientIp ?? undefined,
        userAgent: raw.userAgent,
        valueMyr: r.valueMyr,
      });
    } catch {
      console.error("site-checkout: capi queue failed"); // the checkout URL exists; never fail the visitor over it
    }
  }
  if (r.kind === "embedded")
    return {
      kind: "embedded",
      clientSecret: r.clientSecret,
      publishableKey: r.publishableKey,
      uiMode: r.uiMode,
      ...(r.valueMyr !== undefined && { valueMyr: r.valueMyr }),
    };
  return {
    kind: "redirect",
    url: r.url,
    ...(r.valueMyr !== undefined && { valueMyr: r.valueMyr }),
  };
}

export type CompanionCheck =
  | {
      ok: true;
      lines: string[];
      person: { fullName: string; email: string; phone: string };
    }
  | { ok: false; fields: Record<string, string> };

// Name, a real email and a phone number, all required; the second person must
// not be the buyer.
export function checkCompanion(
  raw: unknown,
  buyerEmail: string,
): CompanionCheck {
  const c =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const str = (v: unknown, max: number) =>
    typeof v === "string" ? v.trim().slice(0, max) : "";
  const fullName = str(c.fullName, 200);
  const email = str(c.email, 320);
  const phone = str(c.phone, 50);
  const bad: Record<string, string> = {};
  if (!fullName) bad.companionFullName = "required";
  if (!email || !isValidEmail(email)) bad.companionEmail = "invalid";
  else if (email.toLowerCase() === buyerEmail.trim().toLowerCase())
    bad.companionEmail = "same_as_buyer";
  if (phone.replace(/\D/g, "").length < 7) bad.companionPhone = "invalid";
  if (Object.keys(bad).length) return { ok: false, fields: bad };
  return {
    ok: true,
    person: { fullName: fullName.replace(/\s+/g, " "), email, phone },
    lines: [
      `Second participant: ${fullName.replace(/\s+/g, " ")}`,
      `Second participant email: ${email}`,
      `Second participant phone: ${phone}`,
    ],
  };
}
