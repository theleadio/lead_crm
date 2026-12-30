// One word for "is this seat paid", for the lists (22 Dec 2026). The enrolment
// page decides the same way, in the same order: a real payment first, then a
// seat covered by the buyer's payment, then what the sign-up sheet says, then
// "not paid yet".
export type PaymentStatus =
  | "paid"
  | "pending"
  | "refunded"
  | "covered"
  | "paid_earlier"
  | "sheet_card"
  | "sheet_paid"
  | "sheet_hrdc_approved"
  | "sheet_hrdc_quoted"
  | "sheet_refund"
  | "sheet_moved"
  | "sheet_invoice"
  | "sheet_not_marked"
  | "sheet_other_copy"
  | "refresher"
  | "free"
  | "hrdc"
  | "hrdc_approved"
  | "free_class"
  | "other_copy"
  | "not_found"
  | "unpaid";

export const PAYMENT_STATUS_LABEL: Record<PaymentStatus, string> = {
  paid: "Paid",
  pending: "Pending",
  refunded: "Refunded",
  covered: "Paid, covered",
  paid_earlier: "Paid on the earlier class",
  sheet_card: "Paid by card",
  sheet_paid: "Paid",
  sheet_hrdc_approved: "Paid by HRDC",
  sheet_hrdc_quoted: "HRDC pending, not paid yet",
  sheet_refund: "Refund noted in the sheet",
  sheet_moved: "Class changed, see sheet remark",
  sheet_invoice: "Invoice sent",
  sheet_not_marked: "Not marked paid in the sheet",
  sheet_other_copy: "Counted in the other copy of this class",
  refresher: "Refresher",
  free: "Free",
  // 24 Dec 2026: HRDC mark with no sheet result yet. Many past ones may be approved, so it
  // must not read "not paid".
  hrdc: "HRDC, status not on file",
  // The seat's HRDC deal is at Grant approved or later: the same word as the sheet's approval.
  hrdc_approved: "Paid by HRDC",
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
  refund: PAYMENT_STATUS_LABEL.sheet_refund,
  moved: PAYMENT_STATUS_LABEL.sheet_moved,
  invoice: PAYMENT_STATUS_LABEL.sheet_invoice,
  not_marked: PAYMENT_STATUS_LABEL.sheet_not_marked,
  other_copy: PAYMENT_STATUS_LABEL.sheet_other_copy,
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
  if (startDate && startDate < today) return PAYMENT_STATUS_LABEL.not_found;
  return PAYMENT_STATUS_LABEL.unpaid;
}

// Display only (30 Dec 2026, Shawn): the other people in a paid group have a
// stored price of 0 because the buyer's seat carries the whole payment. Show
// that, not "RM0.00". Nothing stored or counted changes.
export const GROUP_INCLUDED = "Included in group payment";

export function groupIncludedText(
  pricePaidMyr: string | number | null | undefined,
  paymentStatus: string | null | undefined,
  payerName?: string | null,
): string | null {
  if (paymentStatus !== "covered") return null;
  if (pricePaidMyr === null || pricePaidMyr === undefined) return null;
  if (Number(pricePaidMyr) !== 0) return null;
  return payerName ? `${GROUP_INCLUDED} (${payerName})` : GROUP_INCLUDED;
}
