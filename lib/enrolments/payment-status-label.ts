// One word for "is this seat paid", for the lists (22 Dec 2026). The enrolment
// page decides the same way, in the same order: a real payment first, then a
// seat covered by the buyer's payment, then what the sign-up sheet says, then
// "not paid yet".
export type PaymentStatus =
  | "paid"
  | "pending"
  | "refunded"
  | "covered"
  | "sheet_card"
  | "sheet_paid"
  | "sheet_hrdc_approved"
  | "sheet_hrdc_quoted"
  | "refresher"
  | "free"
  | "hrdc"
  | "free_class"
  | "other_copy"
  | "not_found"
  | "unpaid";

export const PAYMENT_STATUS_LABEL: Record<PaymentStatus, string> = {
  paid: "Paid",
  pending: "Pending",
  refunded: "Refunded",
  covered: "Paid, covered",
  sheet_card: "Paid by card",
  sheet_paid: "Paid",
  sheet_hrdc_approved: "HRDC approved",
  sheet_hrdc_quoted: "Quotation sent, not paid",
  refresher: "Refresher",
  free: "Free",
  hrdc: "HRDC",
  free_class: "Free class",
  other_copy: "Counted in the other copy of this class",
  not_found: "Payment not found, finance to check",
  unpaid: "Not paid yet",
};

// What to show for a seat with no price recorded (Shawn, 24 Dec 2026: no "No payment
// record"). Wording only: it is not a payment and not revenue. Same order as
// paymentStatusSql: what the sheet says, then the funding type, then a past
// class with nothing found ("Payment not found, finance to check"), else
// "Not paid yet" (the class has not started).
const SHEET_LABEL: Record<string, string> = {
  card: PAYMENT_STATUS_LABEL.sheet_card,
  paid: PAYMENT_STATUS_LABEL.sheet_paid,
  hrdc_approved: PAYMENT_STATUS_LABEL.sheet_hrdc_approved,
  hrdc_quoted: PAYMENT_STATUS_LABEL.sheet_hrdc_quoted,
};

export function noPriceLabel(
  fundingType: string | null | undefined,
  sheetPayment?: string | null,
  startDate?: string | null,
  classFlags?: { freeClass?: boolean; otherCopy?: boolean },
  today: string = new Date().toLocaleDateString("en-CA", {
    timeZone: "Asia/Kuala_Lumpur",
  }),
): string {
  if (sheetPayment && SHEET_LABEL[sheetPayment])
    return SHEET_LABEL[sheetPayment];
  if (fundingType === "refresher") return PAYMENT_STATUS_LABEL.refresher;
  if (
    fundingType === "internal" ||
    fundingType === "guest" ||
    fundingType === "leaders_club"
  )
    return PAYMENT_STATUS_LABEL.free;
  if (fundingType === "hrdc") return PAYMENT_STATUS_LABEL.hrdc;
  if (classFlags?.freeClass) return PAYMENT_STATUS_LABEL.free_class;
  if (classFlags?.otherCopy) return PAYMENT_STATUS_LABEL.other_copy;
  if (classFlags?.freeClass) return PAYMENT_STATUS_LABEL.free_class;
  if (classFlags?.otherCopy) return PAYMENT_STATUS_LABEL.other_copy;
  if (startDate && startDate < today) return PAYMENT_STATUS_LABEL.not_found;
  return PAYMENT_STATUS_LABEL.unpaid;
}
