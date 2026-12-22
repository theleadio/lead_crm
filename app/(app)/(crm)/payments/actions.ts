"use server";

import { getCurrentUser } from "@/lib/sales/auth/current-user";
import { markSeen } from "@/lib/sales/payments/seen";

// Server Actions are public POST endpoints: the user comes from the session,
// the time is checked here, and markSeen checks the role again and never
// moves a last visit backwards or into the future.
//
// `at` is when the page was rendered, so a payment that arrives while the
// page is open is still new next time. Nothing is revalidated: the open page
// keeps showing what was new on this visit.
export async function markPaymentsSeen(at: string): Promise<void> {
  const user = await getCurrentUser();
  if (!user) return;
  const t = new Date(at);
  if (typeof at !== "string" || Number.isNaN(t.getTime())) return;
  await markSeen(user, t);
}
