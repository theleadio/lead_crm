import { z } from "zod";
import { ENROLMENT_STATUSES } from "../enrolments/status-rules.ts";
import { personSchema, personUpdateSchema } from "./person.ts";

// Bodies for the §9.11 writes: POST /api/enrolments, POST /api/enrolments/:id/
// status and POST /api/enrolments/:id/transfer (§7.1).

const uuid = z
  .string()
  .regex(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    "Not a valid id",
  );

const reason = z
  .string()
  .trim()
  .min(1, "A reason is required")
  .max(500, "The reason is too long");

// §12.1 / §12.6: a staff create reserves a seat or waits for an offline
// payment. `confirmed` is reached by recording a payment (§9.12) or by a status
// change, never by a create, so it is not in this enum.
export const ENROLMENT_CREATE_STATUSES = [
  "reserved",
  "payment_pending",
] as const;

// Not `.strict()`: §8.3 says the price always comes from the class record on
// the server, so an `amount` or `pricePaidMyr` in the body is dropped here
// rather than answered with a 400. Nothing the client sends can reach money.
export const enrolmentCreateSchema = z.object({
  personId: uuid,
  classId: uuid,
  status: z.enum(ENROLMENT_CREATE_STATUSES, {
    message: "Pick Reserved or Payment pending",
  }),
  payerType: z.enum(["self", "company"], { message: "Pick who is paying" }),
  // The HR officer who registered them (§5); absent for a self-booking.
  bookerPersonId: uuid.nullable().optional(),
  // §9.6 "Create enrolment": the deal this enrolment closes. Absent from the
  // §9.10 roster's own Add control — a walk-in has no deal, and §5 keeps
  // `deal_id` nullable for exactly that.
  dealId: uuid.nullable().optional(),
});

export type EnrolmentCreate = z.infer<typeof enrolmentCreateSchema>;

// The same, for someone not in the CRM yet: their own fields (the People
// screen's rules) instead of a `personId`; person and seat are made together.
export const enrolmentCreateWithPersonSchema = enrolmentCreateSchema
  .omit({ personId: true })
  .extend({ newPerson: personSchema });
export type EnrolmentCreateWithPerson = z.infer<
  typeof enrolmentCreateWithPersonSchema
>;

// §12.4 is checked against the stored status in the service, not here: a body
// is only well-formed or not. A move to `cancelled` carries the reason the
// row stores and the EnrolmentCancelled event reports (§11.1).
export const enrolmentStatusSchema = z
  .object({
    toStatus: z.enum(ENROLMENT_STATUSES),
    reason: reason.optional(),
  })
  .refine((b) => b.toStatus !== "cancelled" || Boolean(b.reason), {
    message: "A reason is required",
    path: ["reason"],
  });

export type EnrolmentStatusBody = z.infer<typeof enrolmentStatusSchema>;

// Price paid edit (18 Dec 2026). numeric(12,2) as a string, like `amountMyr`
// in validation/payment.ts, but zero is allowed: a free seat is RM 0 and the
// column's CHECK is `>= 0`. The reason goes to the audit row.
export const enrolmentPriceSchema = z.object({
  pricePaidMyr: z
    .string()
    .trim()
    .regex(/^\d{1,10}(\.\d{1,2})?$/, "Enter an amount like 3200 or 3200.00"),
  reason,
});

export type EnrolmentPriceBody = z.infer<typeof enrolmentPriceSchema>;

// PATCH /api/enrolments/:id — the Edit dialog. A part left out is unchanged.
export const enrolmentDetailsSchema = z.object({
  // Saved on the person, so it carries the person's own row version.
  ic: z
    .object({
      icNumber: personUpdateSchema.shape.icNumber.unwrap(),
      personVersion: z.number().int().positive(),
    })
    .optional(),
  bookerPersonId: uuid.nullable().optional(),
  price: enrolmentPriceSchema.optional(),
  // An empty string clears it.
  remark: z
    .string()
    .trim()
    .max(500, "Keep the remark under 500 characters")
    .optional(),
});

export type EnrolmentDetailsBody = z.infer<typeof enrolmentDetailsSchema>;

export const enrolmentTransferSchema = z.object({
  toClassId: uuid,
});

export type EnrolmentTransferBody = z.infer<typeof enrolmentTransferSchema>;
