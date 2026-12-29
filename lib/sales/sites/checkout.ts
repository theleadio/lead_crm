import { db } from "../sql.ts";
import { trimUrl } from "../crm/attribution.ts";
import { fbcFrom, queueCapi } from "./capi.ts";
import { isValidEmail } from "../../format/email.ts";
import { checkAnswers, withAnswers } from "./answers.ts";
import { crmRegister, type CrmRegisterInput } from "./crm-api.ts";
import { PUBLIC_HOST, websitePath } from "./host.ts";
import { billingSchema, type Billing } from "../../validation/billing.ts";
import {
  MAX_PAX,
  orderClassCodes,
  pairPriceFor,
  siteSettingsSchema,
} from "./model.ts";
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
  // Everyone after the buyer on a many-people order, in order (the first may
  // come as `companion` instead).
  companions?: unknown;
  // People on the order, buyer included (default 1): 2 on an intake with a
  // 2-pax price, or any number on a many-people block.
  pax?: unknown;
  // A company paying: its e-invoice details (billingSchema), and whether the
  // contact person also takes a seat.
  billing?: unknown;
  attending?: unknown;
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
      uiMode: "embedded_page" | "embedded" | "elements";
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
  // A many-people block is the same again for any number: each extra person
  // pays the class price, and the CRM checks the seats left.
  const pair = pairPriceFor(o, classCode);
  const fixedTwo = o.seats?.[offered.indexOf(classCode)] === 2;
  const pax = fixedTwo ? 1 : paxOf(raw.pax);
  if (
    pax === null ||
    (pax > 1 && !(pax === 2 && pair) && !(o.manyPax && pax <= MAX_PAX))
  )
    return { kind: "invalid", fields: { pax: "invalid" } };
  const pairTicket = pax > 1;
  const people = fixedTwo ? 2 : pax;
  let billing: Billing | undefined;
  if (raw.billing !== undefined && raw.billing !== null) {
    const b = billingSchema.safeParse(raw.billing);
    if (!b.success)
      return {
        kind: "invalid",
        fields: Object.fromEntries(
          b.error.issues.map((i) => [
            `billing_${String(i.path[0] ?? "companyName")}`,
            i.message === "required" ? "required" : "invalid",
          ]),
        ),
      };
    billing = b.data;
  }
  // Only a company's contact person can pay without coming (never on a fixed
  // two-person ticket, whose first person is the buyer).
  const attending = !billing || fixedTwo || raw.attending !== false;
  const companions = checkCompanions(raw, people, attending ? 2 : 1);
  if (!companions.ok) return { kind: "invalid", fields: companions.fields };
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
    companyName:
      billing?.companyName ?? (o.askCompany ? raw.companyName : undefined),
    ...(billing ? { billing, attending } : {}),
    classCode,
    message: withAnswers(undefined, [
      ...answers.lines,
      ...(billing ? billingLines(billing, attending) : []),
      ...companions.lines,
    ]),
    hrdcIntended: answers.hrdc || undefined,
    consentMarketing: raw.consentMarketing,
    captchaToken: raw.captchaToken,
    couponCode:
      o.coupon && raw.couponCode?.trim() ? raw.couponCode.trim() : undefined,
    returnUrl: `${ctx.returnOrigin ?? `https://${ctx.host ?? PUBLIC_HOST}`}${ctx.returnOrigin ? websitePath(thanks.path) : thanks.path}`,
    // Stripe's page sends a cancelled payment back to this order form.
    cancelUrl: `${ctx.returnOrigin ?? `https://${ctx.host ?? PUBLIC_HOST}`}${ctx.returnOrigin ? websitePath(page.path) : page.path}`,
    embedded: true,
    ...(companions.people.length === 1
      ? { companion: companions.people[0] }
      : {}),
    ...(companions.people.length > 1
      ? { companions: companions.people, pax: people }
      : {}),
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

// The head count asked for: a whole number from 1, or null when it is not one.
function paxOf(v: unknown): number | null {
  if (v === undefined || v === null || v === "") return 1;
  const n = typeof v === "number" ? v : Number(String(v).trim());
  return Number.isInteger(n) && n >= 1 ? n : null;
}

// What staff read on the enquiry and deal when a company pays.
const billingLines = (b: Billing, attending: boolean) => [
  `Company paying: ${b.companyName} (SSM ${b.registrationNo}, TIN ${b.tin}${b.sstNo ? `, SST ${b.sstNo}` : ""})`,
  `Billing address: ${b.street}, ${b.postcode} ${b.city}, ${b.state}`,
  `E-invoice email: ${b.billingEmail}`,
  ...(attending ? [] : ["Contact person pays but is not attending"]),
];

// Field names for the extra people: the second person keeps the two-person
// ticket's names (companionFullName ...); the third on is companionFullName_3.
export const companionField = (
  name: "companionFullName" | "companionEmail" | "companionPhone",
  person: number,
) => (person === 2 ? name : `${name}_${person}`);

// Every extra person on an order of `people`: their own name, a real email
// and a phone, none of them the buyer's email or another person's. `first` is
// 2, or 1 when the buyer is not coming and every attendee is listed.
function checkCompanions(
  raw: OrderRaw,
  people: number,
  first = 2,
):
  | {
      ok: true;
      lines: string[];
      people: { fullName: string; email: string; phone: string }[];
    }
  | { ok: false; fields: Record<string, string> } {
  if (people < first) return { ok: true, lines: [], people: [] };
  const list = Array.isArray(raw.companions) ? raw.companions : [raw.companion];
  const bad: Record<string, string> = {};
  const lines: string[] = [];
  const out: { fullName: string; email: string; phone: string }[] = [];
  const seen = new Set<string>();
  for (let n = first; n <= people; n++) {
    const c = checkCompanion(list[n - first], raw.email, n);
    if (!c.ok) {
      for (const [k, v] of Object.entries(c.fields))
        bad[companionField(k as "companionEmail", n)] = v;
      continue;
    }
    const e = c.person.email.toLowerCase();
    if (seen.has(e)) {
      bad[companionField("companionEmail", n)] = "same_as_other";
      continue;
    }
    seen.add(e);
    lines.push(...c.lines);
    out.push(c.person);
  }
  if (Object.keys(bad).length) return { ok: false, fields: bad };
  return { ok: true, lines, people: out };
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
  // Which person on the order this is (2 = the second), for the lines.
  person = 2,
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
    lines:
      person === 2
        ? [
            `Second participant: ${fullName.replace(/\s+/g, " ")}`,
            `Second participant email: ${email}`,
            `Second participant phone: ${phone}`,
          ]
        : [
            `Participant ${person}: ${fullName.replace(/\s+/g, " ")}`,
            `Participant ${person} email: ${email}`,
            `Participant ${person} phone: ${phone}`,
          ],
  };
}
