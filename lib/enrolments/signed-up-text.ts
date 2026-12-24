import { formatDate } from "../format/date.ts";

// "Signed up on" must not show the import date as if it were the real
// sign-up date. When no real date is known the CRM falls back to created_at;
// if that is after the class has ended, the seat was put in later (imported),
// so say so instead of showing a date that looks like a sign-up.
export function signedUpText(e: {
  signedUpAt: string;
  createdAt: string;
  classEndDate: string;
}): string {
  const fellBack = e.signedUpAt === e.createdAt;
  const afterClass = e.createdAt.slice(0, 10) > e.classEndDate.slice(0, 10);
  return fellBack && afterClass
    ? `Imported ${formatDate(e.createdAt)}`
    : formatDate(e.signedUpAt);
}
