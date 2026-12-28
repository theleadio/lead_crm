import { z } from "zod";
import { FONTS } from "./fonts.ts";
import { isRealDate, workshopFormName } from "./workshop-name.ts";

export { workshopFormName };

// Same rule as the route path CHECK in the DB: "/" or 1-5 kebab segments.
export const pathSchema = z
  .string()
  .regex(/^\/([a-z0-9]+(-[a-z0-9]+)*)(\/[a-z0-9]+(-[a-z0-9]+)*){0,4}$|^\/$/);

export function normalizePath(input: string): string {
  // A leading slash is added if missing; doubles collapse below.
  const p = `/${input.trim()}`
    .toLowerCase()
    .replace(/\/+/g, "/")
    .replace(/\/$/, "");
  return p === "" ? "/" : p;
}

// https only: blocks javascript:, data:, http: from ever being stored.
const httpsUrl = z.string().refine((v) => {
  try {
    return new URL(v).protocol === "https:";
  } catch {
    return false;
  }
}, "must be an https:// URL");

// WhatsApp widget holds a phone number (digits, optional leading +, 8-15 digits),
// not a URL; the widget builds the wa.me link itself.
const whatsappNumber = z
  .string()
  .regex(/^\+?\d{8,15}$/, "must be a phone number");

// Site-wide look (editor Typography / Background flyouts). Optional in stored
// settings; pageCss falls back to DEFAULT_THEME.
const hex = z.string().regex(/^#[0-9a-f]{6}$/i, "must be a #rrggbb colour");
export const themeSchema = z.object({
  headFont: z.enum(FONTS),
  bodyFont: z.enum(FONTS),
  text: hex,
  link: hex,
  bg: hex,
});
export type Theme = z.infer<typeof themeSchema>;
export const DEFAULT_THEME: Theme = {
  headFont: "Inter",
  bodyFont: "Inter",
  text: "#111827",
  link: "#2563eb",
  bg: "#ffffff",
};

export const siteSettingsSchema = z.object({
  theme: themeSchema.optional(),
  favicon: httpsUrl.optional(),
  pixels: z.object({
    meta: z.string().optional(),
    google: z.string().optional(),
    linkedin: z.string().optional(),
    tiktok: z.string().optional(),
  }),
  capi: z.boolean(),
  chatWidget: z.object({ whatsapp: whatsappNumber }).optional(),
  paymentMode: z.enum(["live", "test"]),
  seo: z.object({
    title: z.string().optional(),
    description: z.string().optional(),
    image: httpsUrl.optional(),
    noindex: z.boolean().optional(),
  }),
  privacyUrl: httpsUrl.optional(),
});
export type SiteSettings = z.infer<typeof siteSettingsSchema>;

// Extra questions a form or order block can ask on top of the standard ones.
//   text    : one line            choice  : pick one of `options`
//   multi   : tick any of `options`   address : a few lines
//   pax     : a head count (whole number 1-500)
// Answers reach the CRM as "Label: answer" lines in the message. A choice may
// also name the option that means "company funds it through HRDC"; picking it
// sets the lead's hrdcIntended flag.
const RESERVED_KEYS = [
  "fullName",
  "email",
  "phone",
  "companyName",
  "jobTitle",
  "message",
  "classCode",
  "consentMarketing",
];
export const customFieldSchema = z
  .object({
    key: z
      .string()
      .regex(
        /^[a-z][a-zA-Z0-9]{0,29}$/,
        "use letters and digits, starting with a letter",
      ),
    label: z.string().trim().min(1).max(120),
    kind: z.enum(["text", "choice", "multi", "address", "pax"]),
    options: z.array(z.string().trim().min(1).max(100)).max(20).optional(),
    required: z.boolean().optional(),
    hrdcOption: z.string().max(100).optional(),
  })
  .superRefine((f, ctx) => {
    if (RESERVED_KEYS.includes(f.key))
      ctx.addIssue({
        code: "custom",
        path: ["key"],
        message: "this name is already used by a standard field",
      });
    const o = f.options ?? [];
    if (f.kind === "choice" || f.kind === "multi") {
      if (o.length < (f.kind === "choice" ? 2 : 1))
        ctx.addIssue({
          code: "custom",
          path: ["options"],
          message: "add at least two options",
        });
      if (new Set(o).size !== o.length)
        ctx.addIssue({
          code: "custom",
          path: ["options"],
          message: "options must be different",
        });
    } else if (o.length)
      ctx.addIssue({
        code: "custom",
        path: ["options"],
        message: "only choice fields have options",
      });
    if (
      f.hrdcOption &&
      !((f.kind === "choice" || f.kind === "multi") && o.includes(f.hrdcOption))
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["hrdcOption"],
        message: "must be one of the options of a choice or multi field",
      });
    }
  });
export type CustomField = z.infer<typeof customFieldSchema>;

const customFields = z
  .array(customFieldSchema)
  .max(10)
  .optional()
  .refine(
    (a) => !a || new Set(a.map((f) => f.key)).size === a.length,
    "each extra question needs its own name",
  );

export const leadFormSettingsSchema = z
  .object({
    type: z.enum(["workshop", "interest", "enquiry"]),
    workshop: z
      .object({
        title: z.string().min(1),
        date: z.string().refine(isRealDate, "must be a real YYYY-MM-DD date"),
        language: z.enum(["en", "zh"]),
      })
      .optional(),
    formName: z.string().optional(),
    courseCode: z.string().optional(),
    classCode: z.string().optional(),
    fields: z.array(z.enum(["company", "jobTitle", "message"])),
    custom: customFields,
    createDeal: z.boolean(),
    after: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("message"), text: z.string() }),
      z.object({ kind: z.literal("step"), pageId: z.string() }),
      z.object({ kind: z.literal("url"), url: httpsUrl }),
    ]),
  })
  .superRefine((s, ctx) => {
    if (s.type === "workshop" && !s.workshop) {
      ctx.addIssue({
        code: "custom",
        path: ["workshop"],
        message: "required for workshop forms",
      });
    }
  });
export type LeadFormSettings = z.infer<typeof leadFormSettingsSchema>;

// An order block sells one class (`classCode`) or, when `classCodes` is set,
// lets the visitor pick one of several intakes of the same checkout; then
// `classCode` is ignored. Every code must be a CRM class code (publish checks).
export const orderFormSettingsSchema = z.object({
  classCode: z.string(),
  classCodes: z.array(z.string().max(60)).max(12).optional(),
  // "table": the block shows its classes as a ticket table with an order summary.
  layout: z.literal("table").optional(),
  // Ticket names for the table, one per class (same order as classCodes).
  labels: z.array(z.string().trim().min(1).max(200)).max(12).optional(),
  // Heading of the first column of the table (default "Ticket").
  ticketLabel: z.string().trim().min(1).max(40).optional(),
  feeLabel: z.string().trim().min(1).max(40).optional(),
  // A short line under the pay button, inside the form (SalesProcess:
  // "* Payments are non-refundable but transferable *").
  note: z.string().trim().min(1).max(200).optional(),
  // Show an "Enter coupon code" box (Stripe promotion codes).
  coupon: z.boolean().optional(),
  // People each intake covers, same order as classCodes (default 1). An intake
  // of 2 asks the buyer for a second participant's name, email and phone
  // before checkout. One price covers both.
  seats: z
    .array(z.union([z.literal(1), z.literal(2)]))
    .max(12)
    .optional(),
  // Optional 2-pax price (MYR, SST included), same order as classCodes; null
  // or missing = no 2-pax choice for that intake. The visitor picks 1 or 2
  // pax; 2 asks for the second participant and charges this price once for
  // both. The CRM reads it again from the published page, never from the
  // visitor. Ignored on an intake that is already a fixed two-person ticket.
  pairPriceMyr: z
    .array(
      z
        .string()
        .regex(/^\d{1,6}(\.\d{1,2})?$/)
        .nullable(),
    )
    .max(12)
    .optional(),
  // Several people on one order (Shawn, 25 Dec): the buyer picks how many,
  // up to the seats left in the picked class, and each person pays the full
  // price. Every extra person gives their own name, email and phone and gets
  // their own seat. An intake with a 2-pax price keeps that price for 2.
  manyPax: z.boolean().optional(),
  askCompany: z.boolean(),
  custom: customFields,
});
export type OrderFormSettings = z.infer<typeof orderFormSettingsSchema>;

// The class codes an order block offers, as stored (blank entries kept so the
// publish check can refuse them).
export const orderClassCodes = (
  s: Pick<OrderFormSettings, "classCode" | "classCodes">,
): string[] =>
  (s.classCodes?.length ? s.classCodes : [s.classCode]).map((c) => c.trim());

// The 2-pax price an order block offers for one of its classes, or null.
export function pairPriceFor(
  s: Pick<
    OrderFormSettings,
    "classCode" | "classCodes" | "seats" | "pairPriceMyr"
  >,
  classCode: string,
): string | null {
  const i = orderClassCodes(s).indexOf(classCode.trim());
  if (i < 0 || s.seats?.[i] === 2) return null;
  const p = s.pairPriceMyr?.[i];
  return p && Number(p) > 0 ? p : null;
}

// The most people one order can hold, whatever the seats left: every extra
// person is a seat held in one transaction and an id in the payment's
// metadata (paxMetadata). The seats left in the class are the real limit.
export const MAX_PAX = 50;

// What an order of `pax` people pays (MYR string, 2 decimals), or null when
// the block does not offer that many: 1 always; 2 at the intake's 2-pax price
// when it has one; otherwise, on a many-people block, the price once per
// person. The price is the class's, read on the server.
export function orderAmountFor(
  s: Pick<
    OrderFormSettings,
    "classCode" | "classCodes" | "seats" | "pairPriceMyr" | "manyPax"
  >,
  classCode: string,
  pax: number,
  unitPriceMyr: string,
): string | null {
  if (!Number.isInteger(pax) || pax < 1 || pax > MAX_PAX) return null;
  if (pax === 1) return unitPriceMyr;
  const pair = pairPriceFor(s, classCode);
  if (pax === 2 && pair) return pair;
  if (!s.manyPax || !orderClassCodes(s).includes(classCode.trim())) return null;
  const i = orderClassCodes(s).indexOf(classCode.trim());
  if (s.seats?.[i] === 2) return null;
  const sen = Math.round(Number(unitPriceMyr) * 100);
  if (!(sen > 0)) return null;
  return ((sen * pax) / 100).toFixed(2);
}

export function formNameFor(s: LeadFormSettings, pageSlug: string): string {
  if (s.type === "workshop" && s.workshop) {
    return workshopFormName(s.workshop.title, s.workshop.date);
  }
  return s.formName?.trim() || `page:${pageSlug}`;
}

// Page slug used in generated form names: the path without its leading slash,
// "home" for "/".
export const pageSlug = (path: string): string =>
  path === "/" ? "home" : path.slice(1);
