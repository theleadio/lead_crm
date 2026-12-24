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
  | "unpaid";

export const PAYMENT_STATUS_LABEL: Record<PaymentStatus, string> = {
  paid: "Paid",
  pending: "Pending",
  refunded: "Refunded",
  covered: "Paid, covered",
  sheet_card: "Paid by card",
  sheet_paid: "Paid",
  sheet_hrdc_approved: "HRDC approved, awaiting payment",
  sheet_hrdc_quoted: "Quotation sent, not paid",
  unpaid: "Not paid yet",
};
