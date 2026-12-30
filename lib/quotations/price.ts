import { paxRule } from "../sales/sites/pax-rules.ts";

// The standard price per pax, in sen: the payment page's group price. A
// quotation has no pax limit (Shawn, 29 Dec), so past the last step of a
// group price the last step keeps applying. Staff can change the price before
// sending.
export function standardUnitSen(
  course: { track?: string | null; nameEn?: string | null },
  classSen: number,
  pax: number,
): number {
  const steps = paxRule(course)?.offMyr ?? [0];
  const off = Math.round(steps[Math.min(pax, steps.length) - 1] * 100);
  return off < classSen ? classSen - off : classSen;
}
