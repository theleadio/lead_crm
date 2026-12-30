"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { requestAction, type FormState } from "../actions";
import { Field, Note } from "../fields";

const rm = (sen: number) =>
  `RM${(sen / 100).toLocaleString("en-MY", { minimumFractionDigits: 2 })}`;

export function RequestForm({
  classCode,
  unitSen,
}: {
  classCode: string;
  unitSen: number[];
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(
    requestAction,
    {},
  );
  // One per page load, so a double press asks once.
  const [key] = useState(() => crypto.randomUUID());
  const [pax, setPax] = useState("1");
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
      <input type="hidden" name="idempotencyKey" value={key} />
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-2 text-lg font-semibold">Company details</legend>
        <Field state={state} name="companyName" label="Company name" />
        <Field
          state={state}
          name="registrationNo"
          label="Company registration number (SSM)"
        />
        <Field state={state} name="tin" label="Company TIN" />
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
          label="Email for the invoice"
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
          label="Phone number"
          type="tel"
        />
      </fieldset>
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-2 text-lg font-semibold">Your quotation</legend>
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
        <Note state={state} />
        <Button type="submit" size="lg" disabled={pending}>
          {pending ? "Sending…" : "Request quotation"}
        </Button>
        <p className="text-ink-muted text-sm">
          We check it, then email your quotation. Pay later online or by bank
          transfer. Seats are confirmed once payment is received.
        </p>
      </fieldset>
    </form>
  );
}
