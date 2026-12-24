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
  unpaid: "Not paid yet",
};

// What to show for a seat with no price recorded (Shawn, 24 Dec 2026: no "No payment
// record"). Wording only: it is not a payment and not revenue.
export function noPriceLabel(fundingType: string | null | undefined): string {
  if (fundingType === "refresher") return "Refresher";
  if (
    fundingType === "internal" ||
    fundingType === "guest" ||
    fundingType === "leaders_club"
  )
    return "Free";
  if (fundingType === "hrdc") return "HRDC";
  return "Not paid yet";
}
