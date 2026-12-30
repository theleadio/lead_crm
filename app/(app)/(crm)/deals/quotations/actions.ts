"use server";

import { revalidatePath } from "next/cache";
import { getCurrentUser } from "@/lib/auth/current-user";
import { bukkuFromEnv } from "@/lib/bukku/client";
import { markPaid, sendQuotation } from "@/lib/quotations/service";

// lib/quotations checks the role on every call; these only find the user.

export type RowState = {
  error?: string;
  done?: string;
  existing?: { id: number; number: string };
};

const text = (f: FormData, k: string) => String(f.get(k) ?? "");

export async function sendAction(
  _prev: RowState,
  form: FormData,
): Promise<RowState> {
  const user = await getCurrentUser();
  if (!user) return { error: "Sign in again." };
  const r = await sendQuotation(
    {
      id: text(form, "id"),
      version: Number(text(form, "version")),
      unitPrice: text(form, "unitPrice"),
      product: text(form, "product"),
      useQuoteId: Number(text(form, "useQuoteId")) || null,
    },
    user,
    { bukku: bukkuFromEnv() },
  );
  revalidatePath("/deals/quotations");
  return r.ok
    ? { done: `${r.number} sent${r.pdf ? " with its PDF" : " with a link"}.` }
    : { error: r.message, existing: r.existing };
}

export async function markPaidAction(
  _prev: RowState,
  form: FormData,
): Promise<RowState> {
  const user = await getCurrentUser();
  if (!user) return { error: "Sign in again." };
  const r = await markPaid(
    {
      id: text(form, "id"),
      version: Number(text(form, "version")),
      paidOn: text(form, "paidOn"),
    },
    user,
  );
  revalidatePath("/deals/quotations");
  return r.ok ? { done: "Marked paid." } : { error: r.message };
}
