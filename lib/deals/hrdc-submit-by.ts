import { isWorkingDay, type Holidays } from "../enquiries/deadline.ts";

// When the company should have applied to HRD Corp: 2 days after the email
// goes out, and 2 more for as long as that lands on a weekend or a holiday
// (22 Dec 2026, Zixuan). Dates are plain YYYY-MM-DD, Malaysia days.

const DAY_MS = 24 * 60 * 60 * 1000;
const dayOf = (iso: string) => Date.parse(iso) / DAY_MS;

export function submitBy(sentOn: string, holidays: Holidays): string {
  const start = dayOf(sentOn);
  for (let day = start + 2; day < start + 366; day += 2)
    if (isWorkingDay(day, holidays))
      return new Date(day * DAY_MS).toISOString().slice(0, 10);
  throw new Error("no working day within a year: check the holiday table");
}

// HRD Corp wants approval at least 3 days before the training. A warning
// only: staff may still send.
export function tooCloseToClass(
  submitByDate: string,
  classStart: string | null,
): boolean {
  return classStart !== null && dayOf(classStart) - dayOf(submitByDate) < 3;
}
