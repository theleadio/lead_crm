// What a company gives when it pays on the checkout page: exactly what its
// e-invoice needs (Bukku's company contact: registration number and TIN
// required, TIN 11 to 14 characters, address in parts).
import { z } from "zod";
import { isValidEmail } from "../format/email.ts";

const need = (max: number) => z.string().trim().min(1, "required").max(max);

export const billingSchema = z.object({
  companyName: need(200),
  registrationNo: need(30).refine((v) => v.length >= 3, "invalid"),
  tin: z
    .string()
    .transform((v) => v.replace(/[\s-]/g, "").toUpperCase())
    .refine((v) => /^[A-Z0-9]{11,14}$/.test(v), "invalid"),
  sstNo: z
    .string()
    .trim()
    .max(40)
    .nullish()
    .transform((v) => v || null),
  street: need(200),
  postcode: z
    .string()
    .trim()
    .regex(/^\d{5}$/, "invalid"),
  city: need(80),
  state: need(60),
  billingEmail: z
    .string()
    .trim()
    .max(254)
    .refine((v) => isValidEmail(v), "invalid"),
});
export type Billing = z.output<typeof billingSchema>;
export type BillingInput = z.input<typeof billingSchema>;

// A quotation staff type in may go without the two numbers (a government body,
// or not to hand yet). They are needed before anything is paid: the e-invoice
// is made from them.
const blank = z.literal("").nullish();
export const draftBillingSchema = billingSchema.extend({
  registrationNo: blank
    .or(billingSchema.shape.registrationNo)
    .transform((v) => v ?? ""),
  tin: blank.or(billingSchema.shape.tin).transform((v) => v ?? ""),
});
export const companyIdsSchema = billingSchema.pick({
  registrationNo: true,
  tin: true,
});
