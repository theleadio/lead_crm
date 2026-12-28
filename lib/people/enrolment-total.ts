import { sumMyr } from "../format/money.ts";

// The total under a person's Enrolments (Dr Lau, 28 Dec). The rule, shown on
// screen beside the number so it never misleads:
//   counted     confirmed, onboarded, attended, completed: the seat's price
//   pending     reserved, payment pending: shown apart, NOT in the total
//   left out    cancelled, refunded, transferred, waitlisted, no-show
// It adds the price of each seat (what the seat was sold for), not money
// received; a seat with no price adds nothing and is counted in `noPrice`.
export const COUNTED_STATUSES = [
  "confirmed",
  "onboarded",
  "attended",
  "completed",
];
export const PENDING_STATUSES = ["reserved", "payment_pending"];

export type EnrolmentTotal = {
  total: string;
  counted: number;
  noPrice: number;
  pendingTotal: string;
  pending: number;
  leftOut: number;
};

export function enrolmentTotal(
  rows: { status: string; pricePaidMyr: string | null }[],
): EnrolmentTotal {
  const counted = rows.filter((r) => COUNTED_STATUSES.includes(r.status));
  const pending = rows.filter((r) => PENDING_STATUSES.includes(r.status));
  const price = (r: { pricePaidMyr: string | null }) => r.pricePaidMyr ?? "0";
  return {
    total: sumMyr(counted.map(price)),
    counted: counted.length,
    noPrice: counted.filter((r) => !r.pricePaidMyr).length,
    pendingTotal: sumMyr(pending.map(price)),
    pending: pending.length,
    leftOut: rows.length - counted.length - pending.length,
  };
}
