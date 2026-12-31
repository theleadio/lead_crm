"use server";

import { revalidatePath } from "next/cache";
import { runBukku } from "@/lib/payments/bukku";
import { getCurrentUser } from "@/lib/sales/auth/current-user";

// One invoice for one payment finance picked, for money paid before automatic
// invoices started. It does nothing while the BUKKU_* settings are off.
export async function makeInvoice(paymentId: string): Promise<string> {
  const user = await getCurrentUser();
  if (user?.role !== "super_admin" && user?.role !== "finance")
    return "Not allowed.";
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(paymentId))
    return "Not a payment.";
  const r = await runBukku(process.env, undefined, { paymentId });
  revalidatePath("/payments");
  if (!r.enabled) return "Automatic invoices are off.";
  if (r.sent) return "Invoice made.";
  if (r.held) return "Held: see the reason here after reloading.";
  if (r.failed) return "Bukku refused it.";
  if (r.unknown) return "Bukku didn't answer. Press again in 10 minutes.";
  return "The CRM can't invoice this one. Make it in Bukku.";
}
