"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { requestAction, type FormState } from "../actions";
import { Field, Note } from "../fields";
import { OPENED_FIELD, TRAP_FIELD } from "@/lib/public/bot-check";

const rm = (sen: number) =>
  `RM${(sen / 100).toLocaleString("en-MY", { minimumFractionDigits: 2 })}`;

export function RequestForm({
  classCode,
  unitSen,
  staffAction,
  start,
  fromDeal,
  preview,
}: {
  classCode: string;
  unitSen: number[];
  // Given by the CRM's own page: staff type it in, names optional.
  staffAction?: (state: FormState, form: FormData) => Promise<FormState>;
  // Filled in already, from a deal moved off the HRDC board.
  start?: Record<string, string>;
  fromDeal?: string;
  // Staff who may send: saving goes straight to the Bukku preview.
  preview?: boolean;
}) {
  const later = staffAction ? " (optional)" : "";
  const [state, action, pending] = useActionState<FormState, FormData>(
    staffAction ?? requestAction,
    start ? { values: start } : {},
  );
  // One per page load, so a double press asks once.
  const [key] = useState(() => crypto.randomUUID());
  // When this page opened, for the robot check (public form only).
  const [openedAt] = useState(() => String(Date.now()));
  const [pax, setPax] = useState(start ? start.pax : "1");
  const n = Number(pax);
  const unit = Number.isInteger(n) && n > 0 ? unitSen[Math.min(n, 3) - 1] : 0;

  return (
    <form
      key={JSON.stringify(state.values ?? {})}
      action={action}
      className="flex flex-col gap-6"
      noValidate
    >
      <input type="hidden" name="classCode" value={classCode} />
      {fromDeal && <input type="hidden" name="fromDeal" value={fromDeal} />}
      {preview && <input type="hidden" name="then" value="preview" />}
      <input type="hidden" name="idempotencyKey" value={key} />
      {!staffAction && (
        <>
          <input type="hidden" name={OPENED_FIELD} value={openedAt} />
          {/* The trap: off-screen, out of the tab order, hidden from screen
              readers. A person never fills it; a robot does. */}
          <div
            aria-hidden="true"
            className="absolute -left-[9999px] w-px overflow-hidden"
          >
            <label htmlFor="quotation-trap">Leave this empty</label>
            <input
              id="quotation-trap"
              name={TRAP_FIELD}
              type="text"
              tabIndex={-1}
              autoComplete="off"
            />
          </div>
        </>
      )}
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-2 text-lg font-semibold">Company details</legend>
        <Field state={state} name="companyName" label="Company name" />
        <Field
          state={state}
          name="registrationNo"
          label={`Company registration number (SSM)${later}`}
        />
        <Field state={state} name="tin" label={`Company TIN${later}`} />
        <Field state={state} name="street" label="Billing address" />
        <div className="grid grid-cols-2 gap-3">
          <Field
            state={state}
            name="postcode"
            label="Postcode"
            inputMode="numeric"
          />
          <Field state={state} name="city" label="City" />
        </div>
        <Field state={state} name="state" label="State" />
        <Field
          state={state}
          name="billingEmail"
          label={
            staffAction
              ? "Email for the invoice (empty = contact's email)"
              : "Email for the invoice"
          }
          type="email"
        />
        <Field state={state} name="sstNo" label="SST number (if any)" />
      </fieldset>
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-2 text-lg font-semibold">Contact person</legend>
        <Field state={state} name="contactName" label="Full name" />
        <Field state={state} name="contactEmail" label="Email" type="email" />
        <Field
          state={state}
          name="contactPhone"
          label={staffAction ? "Phone number (optional)" : "Phone number"}
          type="tel"
        />
        <Field
          state={state}
          name="copyTo"
          label="Copy the quotation to (optional)"
          type="email"
        />
      </fieldset>
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-2 text-lg font-semibold">
          {staffAction ? "Quotation" : "Your quotation"}
        </legend>
        <Field
          state={state}
          name="pax"
          label="Number of pax"
          inputMode="numeric"
          defaultValue={pax}
          onChange={(e) => setPax(e.target.value)}
        />
        {unit > 0 && (
          <p className="bg-surface-muted rounded-md px-4 py-3 text-sm">
            {n} pax x {rm(unit)} = <strong>{rm(unit * n)}</strong>
          </p>
        )}
        {staffAction && n > 0 && n <= 100 && Number.isInteger(n) && (
          <details
            // Opens by itself when a name needs fixing.
            open={
              Object.keys(state.fields ?? {}).some((k) => k.includes("_")) ||
              undefined
            }
          >
            <summary className="cursor-pointer text-sm font-medium underline">
              Attendee names (optional)
            </summary>
            <p className="text-ink-muted my-2 text-sm">
              Fill in all {n}, or leave all empty and add them later.
            </p>
            {Array.from({ length: n }, (_, i) => (
              <fieldset
                key={i}
                className="border-line mb-3 flex flex-col gap-3 rounded-lg border p-3"
              >
                <legend className="px-1 text-sm font-semibold">
                  Pax {i + 1}
                </legend>
                <Field state={state} name={`fullName_${i}`} label="Full name" />
                <Field
                  state={state}
                  name={`email_${i}`}
                  label="Email"
                  type="email"
                />
                <Field
                  state={state}
                  name={`phone_${i}`}
                  label="Phone number (optional)"
                  type="tel"
                />
              </fieldset>
            ))}
          </details>
        )}
        <Note state={state} />
        {state.fields?.anyway && (
          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" name="anyway" />
            Make another one anyway
          </label>
        )}
        <Button type="submit" size="lg" disabled={pending}>
          {pending
            ? "Saving…"
            : preview
              ? "Preview the PDF"
              : staffAction
                ? "Save quotation"
                : "Request quotation"}
        </Button>
        <p className="text-ink-muted text-sm">
          {staffAction
            ? "Nothing is emailed until someone presses Confirm and send."
            : "We check it, then email your quotation. Pay later online or by bank transfer. Seats are confirmed once payment is received."}
        </p>
      </fieldset>
    </form>
  );
}
