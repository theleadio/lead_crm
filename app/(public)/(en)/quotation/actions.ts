"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { createCheckoutSession } from "../../../../lib/payments/checkout.ts";
import { normalizePhoneE164 } from "../../../../lib/format/phone.ts";
import {
  ipLimited,
  phoneLimited,
  rateLimitSecret,
  requestIp,
} from "../../../../lib/public/guard.ts";
import {
  payOnline,
  requestQuotation,
  saveAttendees,
  uploadSlip,
  type Person,
} from "../../../../lib/quotations/service.ts";

// A Server Action is a public POST endpoint: each one is rate limited and
// every input is checked in lib/quotations.

export type FormState = {
  error?: string;
  done?: string;
  fields?: Record<string, string>;
  values?: Record<string, string>;
};

const env = () => process.env as Record<string, string | undefined>;

async function limited(): Promise<boolean> {
  return rateLimitSecret(env())
    ? ipLimited(env(), requestIp(await headers()))
    : false;
}
const BUSY = "Too many requests. Try again in a minute.";
const FAILED =
  "Something went wrong. Please try again, or email hi@thelead.io.";

const text = (form: FormData, k: string) =>
  String(form.get(k) ?? "").slice(0, 500);

async function run(
  values: Record<string, string>,
  fn: () => Promise<FormState>,
): Promise<FormState> {
  try {
    if (await limited()) return { error: BUSY, values };
    return { values, ...(await fn()) };
  } catch (e) {
    console.error("quotation:", e instanceof Error ? e.message : String(e));
    return { error: FAILED, values };
  }
}

export async function requestAction(
  _prev: FormState,
  form: FormData,
): Promise<FormState> {
  const values = Object.fromEntries(
    [...form.keys()].map((k) => [k, text(form, k)]),
  );
  let token = "";
  const state = await run(values, async () => {
    const phone = normalizePhoneE164(text(form, "contactPhone"));
    if (await phoneLimited(phone)) return { error: BUSY };
    const r = await requestQuotation({
      classCode: text(form, "classCode"),
      pax: Number(text(form, "pax")),
      idempotencyKey: text(form, "idempotencyKey"),
      contact: {
        fullName: text(form, "contactName"),
        email: text(form, "contactEmail"),
        phone: text(form, "contactPhone"),
      },
      billing: {
        companyName: text(form, "companyName"),
        registrationNo: text(form, "registrationNo"),
        tin: text(form, "tin"),
        sstNo: text(form, "sstNo"),
        street: text(form, "street"),
        postcode: text(form, "postcode"),
        city: text(form, "city"),
        state: text(form, "state"),
        billingEmail: text(form, "billingEmail"),
      },
    });
    if (!r.ok) {
      // The contact's fields are named apart from the company's on the form.
      const rename: Record<string, string> = {
        fullName: "contactName",
        email: "contactEmail",
        phone: "contactPhone",
      };
      return {
        error: r.message,
        fields: Object.fromEntries(
          Object.entries(r.fields ?? {}).map(([k, v]) => [rename[k] ?? k, v]),
        ),
      };
    }
    token = r.token;
    return {};
  });
  if (token) redirect(`/quotation/view/${token}`);
  return state;
}

export async function attendeesAction(
  _prev: FormState,
  form: FormData,
): Promise<FormState> {
  const values = Object.fromEntries(
    [...form.keys()].map((k) => [k, text(form, k)]),
  );
  const pax = Math.min(Number(text(form, "pax")) || 0, 1000);
  const people: Person[] = Array.from({ length: pax }, (_, i) => ({
    fullName: text(form, `fullName_${i}`),
    email: text(form, `email_${i}`),
    phone: text(form, `phone_${i}`),
  }));
  return run(values, async () => {
    const r = await saveAttendees(text(form, "token"), people);
    // The page shows the ways to pay once the names are in.
    if (r.ok) revalidatePath("/quotation/view/[token]", "page");
    return r.ok
      ? { done: "Attendees saved." }
      : { error: r.message, fields: r.fields };
  });
}

export async function payAction(
  _prev: FormState,
  form: FormData,
): Promise<FormState> {
  let url = "";
  const state = await run({}, async () => {
    const r = await payOnline(text(form, "token"), {
      checkout: createCheckoutSession(env()),
    });
    if (!r.ok) return { error: r.message };
    url = r.url;
    return {};
  });
  if (url) redirect(url);
  return state;
}

export async function slipAction(
  _prev: FormState,
  form: FormData,
): Promise<FormState> {
  return run({}, async () => {
    const file = form.get("slip");
    if (!(file instanceof File) || !file.size)
      return { error: "Choose the slip first." };
    if (file.size > 5 * 1024 * 1024)
      return { error: "That file is over 5MB. Try a photo instead." };
    const r = await uploadSlip(
      text(form, "token"),
      new Uint8Array(await file.arrayBuffer()),
    );
    if (r.ok) revalidatePath("/quotation/view/[token]", "page");
    return r.ok
      ? { done: "Slip received. We'll check the bank and email you." }
      : { error: r.message };
  });
}
