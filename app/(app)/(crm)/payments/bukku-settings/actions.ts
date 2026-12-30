"use server";

import { revalidatePath } from "next/cache";
import { runBukku } from "@/lib/payments/bukku";
import { getCurrentUser } from "@/lib/sales/auth/current-user";

// Runs the sender once for what is waiting, for the first test invoice
// (BUKKU_ONLY_PAYMENT_ID) and after fixing held ones. It does nothing while
// the BUKKU_* settings are off.
export async function sendWaitingInvoices(): Promise<string> {
  const user = await getCurrentUser();
  if (user?.role !== "super_admin") return "Not allowed.";
  const r = await runBukku(process.env, undefined, { limit: 5 });
  revalidatePath("/payments");
  if (!r.enabled) return "Automatic invoices are off.";
  return `Sent ${r.sent}, held ${r.held}, refused ${r.failed}, no answer ${r.unknown}.`;
}
