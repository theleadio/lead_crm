"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import {
  attendeesAction,
  companyIdsAction,
  payAction,
  slipAction,
  type FormState,
} from "../../actions";
import { box, Field, Note } from "../../fields";

type Person = { fullName: string; email: string; phone: string };

export function Attendees({
  token,
  pax,
  saved,
  staffAction,
}: {
  token: string;
  pax: number;
  saved: Person[] | null;
  // The CRM's own save: phone numbers may be left out.
  staffAction?: (state: FormState, form: FormData) => Promise<FormState>;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(
    staffAction ?? attendeesAction,
    {},
  );
  return (
    <form
      key={JSON.stringify(state.values ?? {})}
      action={action}
      className="flex flex-col gap-4"
      noValidate
    >
      <input type="hidden" name="token" value={token} />
      <input type="hidden" name="pax" value={pax} />
      {Array.from({ length: pax }, (_, i) => (
        <fieldset
          key={i}
          className="border-line flex flex-col gap-3 rounded-lg border p-3"
        >
          <legend className="px-1 text-sm font-semibold">Pax {i + 1}</legend>
          <Field
            state={state}
            name={`fullName_${i}`}
            label="Full name"
            defaultValue={saved?.[i]?.fullName}
          />
          <Field
            state={state}
            name={`email_${i}`}
            label="Email"
            type="email"
            defaultValue={saved?.[i]?.email}
          />
          <Field
            state={state}
            name={`phone_${i}`}
            label={staffAction ? "Phone number (optional)" : "Phone number"}
            type="tel"
            defaultValue={saved?.[i]?.phone}
          />
        </fieldset>
      ))}
      <Note state={state} />
      <Button type="submit" variant="outline" disabled={pending}>
        {pending ? "Saving…" : "Save attendees"}
      </Button>
    </form>
  );
}

export function PayOnline({ token, total }: { token: string; total: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(
    payAction,
    {},
  );
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="token" value={token} />
      <Note state={state} />
      <Button type="submit" size="lg" disabled={pending}>
        {pending ? "Opening…" : `Pay online ${total}`}
      </Button>
    </form>
  );
}

export function Slip({ token }: { token: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(
    slipAction,
    {},
  );
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="token" value={token} />
      <label className="flex flex-col gap-1 text-sm font-medium">
        Transfer slip (photo or PDF, up to 5MB)
        <input
          type="file"
          name="slip"
          accept="image/*,application/pdf"
          className={box}
        />
      </label>
      <Note state={state} />
      <Button type="submit" variant="outline" disabled={pending}>
        {pending ? "Uploading…" : "I have paid"}
      </Button>
    </form>
  );
}

export function CompanyIds({
  token,
  registrationNo,
  tin,
}: {
  token: string;
  registrationNo: string;
  tin: string;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(
    companyIdsAction,
    {},
  );
  return (
    <form
      key={JSON.stringify(state.values ?? {})}
      action={action}
      className="flex flex-col gap-3"
      noValidate
    >
      <input type="hidden" name="token" value={token} />
      <Field
        state={state}
        name="registrationNo"
        label="Company registration number (SSM)"
        defaultValue={registrationNo}
      />
      <Field state={state} name="tin" label="Company TIN" defaultValue={tin} />
      <Note state={state} />
      <Button type="submit" variant="outline" disabled={pending}>
        {pending ? "Saving…" : "Save company numbers"}
      </Button>
    </form>
  );
}
