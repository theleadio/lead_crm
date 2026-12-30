"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { FormState } from "@/app/(public)/(en)/quotation/actions";
import {
  attendeesInput,
  contactFields,
  requestInput,
} from "@/app/(public)/(en)/quotation/input";
import { getCurrentUser } from "@/lib/auth/current-user";
import { bukkuFromEnv } from "@/lib/bukku/client";
import {
  cancelQuotation,
  canPreviewQuotation,
  changePax,
  markPaid,
  quotationById,
  sendQuotation,
  saveStaffAttendees,
  startQuotation,
  updateCompany,
} from "@/lib/quotations/service";
import { moveSide } from "@/lib/quotations/clash";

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
  const preview = form.get("intent") === "preview";
  const r = await sendQuotation(
    {
      id: text(form, "id"),
      version: Number(text(form, "version")),
      unitPrice: text(form, "unitPrice"),
      product: text(form, "product"),
      copyTo: text(form, "copyTo"),
      useQuoteId: Number(text(form, "useQuoteId")) || null,
      preview,
      expect: text(form, "expect") || undefined,
    },
    user,
    { bukku: bukkuFromEnv() },
  );
  revalidatePath("/deals/quotations", "layout");
  if (!r.ok) return { error: r.message, existing: r.existing };
  if (preview)
    return {
      done: r.stale
        ? `${r.stale} is no longer used. Void it in Bukku.`
        : undefined,
    };
  return {
    done: `${r.number} sent${r.pdf ? " with its PDF" : " with a link"}.`,
  };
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
  revalidatePath("/deals/quotations", "layout");
  return r.ok ? { done: "Marked paid." } : { error: r.message };
}

export async function startAction(
  _prev: FormState,
  form: FormData,
): Promise<FormState> {
  const values = Object.fromEntries(
    [...form.keys()].map((k) => [k, text(form, k)]),
  );
  const user = await getCurrentUser();
  if (!user) return { error: "Sign in again.", values };
  const r = await startQuotation(
    {
      ...requestInput(form),
      attendees: attendeesInput(form),
      anyway: form.get("anyway") === "on",
      fromDeal: text(form, "fromDeal") || undefined,
    },
    user,
  );
  // Only the contact's fields are renamed; attendee fields keep their number.
  if (!r.ok)
    return { error: r.message, fields: contactFields(r.fields), values };
  // "Preview the PDF": whoever may preview gets the Bukku document straight away.
  // Nothing is emailed. If Bukku can't, the next screen offers Preview again.
  // The next screen says why there is no PDF, if there isn't one.
  let preview = "";
  if (form.get("then") === "preview" && (await canPreviewQuotation(user)))
    try {
      const q = await quotationById(r.id, user);
      if (q?.status === "requested" && !q.preview) {
        if (!q.product) preview = "?preview=product";
        else {
          const made = await sendQuotation(
            {
              id: q.id,
              version: q.version,
              unitPrice: q.unit,
              product: q.product,
              preview: true,
            },
            user,
            { bukku: bukkuFromEnv() },
          );
          if (!made.ok) preview = "?preview=failed";
        }
      }
    } catch (e) {
      console.error("quotation preview:", e instanceof Error ? e.message : e);
      preview = "?preview=failed";
    }
  revalidatePath("/deals/quotations", "layout");
  redirect(`/deals/quotations/${r.id}${preview}`);
}

export async function paxAction(
  _prev: RowState,
  form: FormData,
): Promise<RowState> {
  const user = await getCurrentUser();
  if (!user) return { error: "Sign in again." };
  const r = await changePax(
    {
      id: text(form, "id"),
      version: Number(text(form, "version")),
      pax: Number(text(form, "pax")),
    },
    user,
  );
  revalidatePath("/deals/quotations", "layout");
  return r.ok ? {} : { error: r.message };
}

export async function cancelAction(
  _prev: RowState,
  form: FormData,
): Promise<RowState> {
  const user = await getCurrentUser();
  if (!user) return { error: "Sign in again." };
  const r = await cancelQuotation(
    { id: text(form, "id"), version: Number(text(form, "version")) },
    user,
  );
  revalidatePath("/deals/quotations", "layout");
  return r.ok ? {} : { error: r.message };
}

export async function namesAction(
  _prev: FormState,
  form: FormData,
): Promise<FormState> {
  const values = Object.fromEntries(
    [...form.keys()].map((k) => [k, text(form, k)]),
  );
  const user = await getCurrentUser();
  if (!user) return { error: "Sign in again.", values };
  const r = await saveStaffAttendees(
    text(form, "token"),
    attendeesInput(form),
    user,
  );
  revalidatePath("/deals/quotations", "layout");
  return r.ok
    ? { done: "Attendees saved.", values }
    : { error: r.message, fields: r.fields, values };
}

export async function moveAction(
  _prev: RowState,
  form: FormData,
): Promise<RowState> {
  const user = await getCurrentUser();
  if (!user) return { error: "Sign in again." };
  const id = text(form, "id");
  const r = await moveSide(id, user);
  if (!r.ok) return { error: r.message };
  revalidatePath("/deals");
  redirect(
    r.to === "non-HRDC"
      ? `/deals/quotations/new?deal=${encodeURIComponent(id)}`
      : `/deals/${encodeURIComponent(id)}`,
  );
}

export async function companyAction(
  _prev: RowState,
  form: FormData,
): Promise<RowState> {
  const user = await getCurrentUser();
  if (!user) return { error: "Sign in again." };
  const r = await updateCompany(
    {
      id: text(form, "id"),
      version: Number(text(form, "version")),
      companyName: text(form, "companyName"),
      street: text(form, "street"),
      postcode: text(form, "postcode"),
      city: text(form, "city"),
      state: text(form, "state"),
      billingEmail: text(form, "billingEmail"),
    },
    user,
  );
  revalidatePath("/deals/quotations", "layout");
  return r.ok ? { done: "Saved." } : { error: r.message };
}
