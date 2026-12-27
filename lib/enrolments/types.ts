import type { PaymentStatus } from "./payment-status-label.ts";
import type { EnrolmentStatus } from "./status-rules.ts";

// Spec §9.11 Enrolment detail: one person's place in one class, as the screen
// reads it. Money stays a decimal string (§4, §12.7) — `price_paid_myr` is the
// snapshot taken at purchase, never the class's current price.

export type EnrolmentPaymentRow = {
  id: string;
  method: string;
  amountMyr: string;
  status: string;
  paidAt: string | null;
  // §9.12: the bank or invoice reference the payment was recorded with. Shared
  // by every payment of one corporate invoice, so it is not an id.
  referenceNo: string | null;
  // Whether a proof file is stored, rather than its key: the file is reached
  // only through `GET /api/payments/:id/proof`, which audits the read (§6, §14).
  hasProof: boolean;
  // Stripe's hosted receipt, stored by the webhook for card and FPX payments.
  // An https URL on stripe.com; null for manual payments and older rows.
  receiptUrl: string | null;
};

export const SHEET_PAYMENTS = [
  "card",
  "paid",
  "hrdc_approved",
  "hrdc_quoted",
  // 24 Dec 2026: what the sign-up sheet says for seats with no payment found (words only,
  // no revenue, no payment record).
  "refund",
  "moved",
  "invoice",
  "not_marked",
  "other_copy",
] as const;
export type SheetPayment = (typeof SHEET_PAYMENTS)[number];

export const SHEET_PAYMENT_LABEL: Record<SheetPayment, string> = {
  card: "Paid by card",
  paid: "Paid",
  hrdc_approved: "Paid by HRDC",
  hrdc_quoted: "HRDC pending, not paid yet",
  refund: "Refund noted in the sheet",
  moved: "Class changed, see sheet remark",
  invoice: "Invoice sent",
  not_marked: "Not marked paid in the sheet",
  other_copy: "Counted in the other copy of this class",
};

export type EnrolmentDetail = {
  id: string;
  // Integer row version (migration 005); every write sends it as If-Match.
  version: number;
  status: EnrolmentStatus;
  payerType: string;
  // The deal's company, else the one the person works for now.
  companyName: string | null;
  companyId: string | null;
  // What the sign-up sheet says about the money; not a payment record.
  sheetPayment: SheetPayment | null;
  personId: string;
  // §11.2: a WhatsApp-only person has no name, so the phone stands in.
  personName: string;
  icNumber: string | null;
  // The person's own row version: an IC number edit writes `person`.
  personVersion: number;
  // Staff note on this seat.
  remark: string | null;
  bookerPersonId: string | null;
  bookerName: string | null;
  dealId: string | null;
  classId: string;
  classCode: string;
  courseName: string;
  classLanguage: string;
  classStartDate: string;
  classEndDate: string;
  classCourseId: string;
  classStatus: string;
  // §12.1, the database's numbers, never recomputed on screen.
  capacity: number;
  confirmedCount: number;
  reservedCount: number;
  seatsAvailable: number;
  pricePaidMyr: string | null;
  onboardingStep: number;
  certificateNo: string | null;
  progressPct: number | null;
  seatReservedUntil: string | null;
  cancelledReason: string | null;
  completedAt: string | null;
  // Set when the status is `transferred` (§5), so the screen can follow it.
  transferredToEnrolmentId: string | null;
  transferredToClassCode: string | null;
  transferredToClassName: string | null;
  createdAt: string;
  // The date the person really signed up: the enrolment's own signed_up_at,
  // else the deal's first touchpoint, else created_at (which for imported
  // rows is the import date).
  signedUpAt: string;
  // Where they came from: signup_source, else the deal's touchpoint (utm
  // source, else its channel/form). Null when nothing is known.
  signupSource: string | null;
  // §6 payment row: null when the viewer may not read payments at all, so an
  // empty list and no access read differently on screen.
  payments: EnrolmentPaymentRow[] | null;
  // Moved here from another seat that holds the succeeded payment.
  paidOnEarlierSeat: { enrolmentId: string; classLabel: string } | null;
  // The same word the lists show; null when payments is null.
  paymentStatus: PaymentStatus | null;
  // Two-person ticket: the buyer's seat in this class holds a succeeded
  // payment that covers this person too. Display only; revenue counts once.
  coveredByName: string | null;
};

// One row of the enrolments list (§9.11 list, §7 `{ data, page }`). Narrower
// than EnrolmentDetail on purpose: a table view never eager-loads whole
// relations (§7), so there is no payment, no booker and no onboarding here.
export type EnrolmentListItem = {
  id: string;
  personId: string;
  // §11.2: a WhatsApp-only person has no name, so the phone stands in.
  personName: string;
  classId: string;
  classCode: string;
  courseName: string;
  classLanguage: string;
  classStartDate: string;
  classEndDate: string;
  status: EnrolmentStatus;
  // §12.1, decided by the one seat predicate rather than by reading `status`
  // again on screen.
  holdsSeat: boolean;
  // Paid or not, from payments, the covering seat or the sign-up sheet; null
  // where the viewer may not read payments.
  paymentStatus: PaymentStatus | null;
  payerType: string;
  pricePaidMyr: string | null;
  createdAt: string;
  // created_at, unless the real sign-up date is known (signed_up_at).
  signedUpAt: string;
  // When a reserved seat's hold runs out (§12.1); null when nothing is held.
  seatReservedUntil: string | null;
};

type BadgeVariant =
  "default" | "secondary" | "success" | "warning" | "destructive";

// The §12.4 statuses as colours, shared by the §9.11 detail header and the
// list, so a status never reads green on one screen and grey on the other.
// The label carries the meaning too, so the colour is never the only signal
// (§13).
export const ENROLMENT_STATUS_BADGE: Record<string, BadgeVariant> = {
  reserved: "warning",
  payment_pending: "warning",
  waitlisted: "secondary",
  confirmed: "success",
  onboarded: "success",
  attended: "success",
  completed: "default",
  no_show: "destructive",
  transferred: "secondary",
  cancelled: "destructive",
  refunded: "destructive",
};

// One option in the transfer picker (§9.11): the class, and whether it has
// room. Built from the §9.8 list read, so the seat numbers are §12.1's.
export type TransferTarget = {
  id: string;
  code: string;
  courseName: string;
  language: string;
  startDate: string;
  endDate: string;
  seatsAvailable: number;
  capacity: number;
};
