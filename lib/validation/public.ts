import { z } from "zod";
import { isValidEmail } from "../format/email.ts";
import { billingSchema } from "./billing.ts";

// Spec §8: the public API's input rules. Every string has a length limit —
// this is the trust boundary, so nothing here is open-ended (spec §14).

// A zero character or half an emoji can't be stored, and would lose the whole
// request: they are taken out.
const storable = (s: string) => s.replaceAll("\0", "").replace(/\p{Cs}/gu, "");

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => storable(v ?? "") || null);

// Too long is cut, not refused: staff check it, and the request still arrives.
const clipped = (max: number) =>
  z
    .union([z.string(), z.number()])
    .nullish()
    .transform((v) =>
      storable(
        storable(String(v ?? ""))
          .trim()
          .slice(0, max),
      ),
    );

// GET /api/public/schedule (§8.1). All optional; never more than 100 rows (§14).
export const scheduleQuerySchema = z.object({
  language: z.enum(["en", "zh"]).optional(),
  track: z
    .enum([
      "certification",
      "mastery",
      "masterclass",
      "workshop",
      "conference",
      "corporate",
    ])
    .optional(),
  city: z.string().trim().min(1).max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type ScheduleQuery = z.infer<typeof scheduleQuerySchema>;

export const attributionSchema = z.object({
  utmSource: text(200),
  utmMedium: text(200),
  utmCampaign: text(200),
  utmContent: text(200),
  utmTerm: text(200),
  utmId: text(200),
  utmAdId: text(200),
  gclid: text(200),
  fbclid: text(500),
  gbraid: text(200),
  wbraid: text(200),
  liFatId: text(200),
  ttclid: text(200),
  landingUrl: text(2000),
  referrer: text(2000),
  firstTouch: z
    .object({
      utmSource: text(200),
      utmMedium: text(200),
      utmCampaign: text(200),
      utmContent: text(200),
      utmTerm: text(200),
      utmId: text(200),
      utmAdId: text(200),
      gclid: text(200),
      fbclid: text(500),
      landingUrl: text(2000),
      referrer: text(2000),
      occurredAt: text(40),
    })
    .nullish(),
});

// POST /api/public/leads (§8.2). Required: fullName and one of email/phone.
export const leadSchema = z
  .object({
    idempotencyKey: z
      .string()
      .trim()
      .min(8)
      .max(100)
      .regex(/^[A-Za-z0-9_.:-]+$/, "Letters, digits and _ . : - only")
      .nullish()
      .transform((v) => v || null),
    formName: text(200),
    fullName: z
      .string()
      .transform(storable)
      .pipe(z.string().trim().min(1, "Full name is required").max(200)),
    email: z
      .string()
      .trim()
      .max(254)
      .nullish()
      .transform((v) => v || null)
      .refine((v) => v === null || isValidEmail(v), "Enter a valid email"),
    phone: text(40),
    companyName: text(200),
    jobTitle: text(200),
    preferredLanguage: z
      .enum(["en", "zh"])
      .nullish()
      .transform((v) => v ?? "en"),
    courseInterest: text(50),
    classCode: text(100),
    message: text(2000),
    consentMarketing: z
      .boolean()
      .nullish()
      .transform((v) => v === true),
    hrdcIntended: z
      .boolean()
      .nullish()
      .transform((v) => v === true),
    // How many people a company request is for (an HRDC quotation's pax).
    headcount: z
      .number()
      .int()
      .min(1)
      .max(1000)
      .nullish()
      .transform((v) => v ?? null),
    // The HRDC form's company address and participants. Kept on the deal until
    // Finance checks them (lib/deals/hrdc-request.ts).
    companyAddress: clipped(1000).transform((v) => v || null),
    participants: z
      .array(
        z.object({
          fullName: clipped(200),
          icNumber: clipped(40),
          designation: clipped(200),
          email: clipped(254),
          phone: clipped(40),
        }),
      )
      .max(100)
      .nullish()
      .transform((v) => v ?? []),
    // false = capture the person and touchpoint only; no deal made or attached.
    createDeal: z
      .boolean()
      .nullish()
      .transform((v) => v !== false),
    attribution: attributionSchema.nullish(),
    // When a relayed sign-up was really made (the Facebook lead form time, sent
    // by n8n). Only used for free workshop forms.
    submittedAt: text(40),
    captchaToken: z.string().max(4096).nullish(),
  })
  .superRefine((v, ctx) => {
    if (!v.email && !v.phone)
      ctx.addIssue({
        code: "custom",
        path: ["email"],
        message: "Enter an email or a phone number",
      });
  });
export type LeadInput = z.output<typeof leadSchema>;

// POST /api/public/register (§8.3): everything §8.2 takes, plus the class to
// book and whether HRDC is claimed — both required, because a registration
// with no class is not one, and the HRDC answer decides whether the visitor
// ever reaches Stripe.
//
// `locale` was added to the body on 26 Oct with Shawn's agreement: it picks
// between the English and Chinese return addresses and nothing else. It is
// not stored, not part of the capture, and not the lead's preferred language.
const companionSchema = z.object({
  fullName: z.string().trim().min(1).max(200),
  email: z
    .string()
    .trim()
    .max(254)
    .refine((v) => isValidEmail(v), "Enter a valid email"),
  phone: z.string().trim().min(5).max(40),
});

export const registerSchema = leadSchema.safeExtend({
  // A company paying: its e-invoice details. Null = the person pays.
  billing: billingSchema.nullish().transform((v) => v ?? null),
  // Only read with `billing`: false = the contact person pays but takes no
  // seat, so every seat is one of `companions`.
  attending: z
    .boolean()
    .nullish()
    .transform((v) => v !== false),
  classCode: z.string().trim().min(1, "Choose a class").max(100),
  hrdcIntended: z
    .boolean()
    .nullish()
    .transform((v) => v === true),
  locale: z
    .enum(["en", "zh"])
    .nullish()
    .transform((v) => v ?? "en"),
  // Where Stripe sends the payer back (lead_sales pages). Anything off
  // https://ai.thelead.io/ is ignored in returnUrls, not rejected.
  returnUrl: text(2000),
  // Where a cancelled payment goes back to (the CRM site's own order form).
  // Off our own hosts it is ignored in returnUrls, like returnUrl.
  cancelUrl: text(2000),
  // A Stripe promotion code typed on a lead_sales page; checked in register().
  couponCode: text(40),
  // The page can show Stripe's card form inside itself. Only honoured when the
  // server has a publishable key; otherwise the answer is the usual payment URL.
  embedded: z
    .boolean()
    .nullish()
    .transform((v) => v === true),
  // The second participant of a two-person ticket. Their seat is held with the
  // buyer's and confirmed with the one payment.
  companion: companionSchema.nullish().transform((v) => v ?? null),
  // A many-people order: everyone after the buyer, in order. Each gets their
  // own seat, held with the buyer's and confirmed with the one payment. Sent
  // instead of `companion` (one person in this list is the same as it).
  companions: z
    .array(companionSchema)
    .max(49)
    .nullish()
    .transform((v) => v ?? null),
  // How many people the order is for, buyer included (default 1). More than 1
  // needs `pairTicket` (where the CRM reads what the page offers) and one
  // companion per extra person.
  pax: z
    .number()
    .int()
    .min(1)
    .max(50)
    .nullish()
    .transform((v) => v ?? 1),
  // A 2-pax or many-people ticket: the published order block that offers it.
  // Only where to read the offer is sent; register() reads the amount there.
  pairTicket: z
    .object({
      pageId: z.uuid(),
      formId: z.string().trim().min(1).max(100),
    })
    .nullish()
    .transform((v) => v ?? null),
});
export type RegisterInput = z.output<typeof registerSchema>;
