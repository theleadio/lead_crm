"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  companyAction,
  markPaidAction,
  sendAction,
  type RowState,
} from "./actions";

const Say = ({ state }: { state: RowState }) =>
  state.error ? (
    <p role="alert" className="text-danger text-sm">
      {state.error}
    </p>
  ) : state.done ? (
    <p role="status" className="text-sm">
      {state.done}
    </p>
  ) : null;

export function CheckAndSend({
  id,
  version,
  unit,
  product,
  copyTo,
  products,
  label,
  company,
  billTo,
  emails,
  course,
  pax,
}: {
  id: string;
  version: number;
  unit: string;
  product: string;
  copyTo: string;
  products: string[];
  label: string;
  // Shown in the preview, as the quotation will carry them.
  company: string;
  billTo: string[];
  emails: string[];
  course: string;
  pax: number;
}) {
  const [state, action, pending] = useActionState<RowState, FormData>(
    sendAction,
    {},
  );
  const [price, setPrice] = useState(unit);
  const [name, setName] = useState(products.includes(product) ? product : "");
  const [copy, setCopy] = useState(copyTo);
  // The values the preview was opened with; any change closes it again.
  const [seen, setSeen] = useState("");
  const now = JSON.stringify([price, name, copy]);
  const open = seen === now;
  const rm = (v: number) =>
    `RM${v.toLocaleString("en-MY", { minimumFractionDigits: 2 })}`;
  const amount = Number(price);
  const ready = amount > 0 && name !== "";
  const to = [...new Set([...emails, copy.trim().toLowerCase()])].filter(
    Boolean,
  );
  const row = (a: string, b: string) => (
    <div className="grid grid-cols-[7rem_1fr] gap-2">
      <dt className="text-ink-muted">{a}</dt>
      <dd className="break-words whitespace-pre-line">{b}</dd>
    </div>
  );

  return (
    <form
      action={action}
      // Enter in a box must not send: only the button in the preview does.
      onKeyDown={(e) => {
        if (e.key === "Enter" && e.target instanceof HTMLInputElement) {
          e.preventDefault();
          if (ready) setSeen(now);
        }
      }}
      className="flex flex-wrap items-end gap-2"
    >
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="version" value={version} />
      <label className="text-xs font-medium">
        Price per pax (RM)
        <Input
          name="unitPrice"
          inputMode="decimal"
          value={price}
          onChange={(e) => setPrice(e.target.value)}
          className="w-32"
        />
      </label>
      <label className="text-xs font-medium">
        Also copy to
        <Input
          name="copyTo"
          type="email"
          value={copy}
          onChange={(e) => setCopy(e.target.value)}
          className="w-52"
        />
      </label>
      <label className="text-xs font-medium">
        Bukku product
        <select
          name="product"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="border-line-strong bg-surface block h-9 rounded-md border px-2 text-sm"
        >
          <option value="">Choose…</option>
          {products.map((p) => (
            <option key={p}>{p}</option>
          ))}
        </select>
      </label>
      {state.existing && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="useQuoteId" value={state.existing.id} />
          Send {state.existing.number} instead of making a new one
        </label>
      )}
      {!open && (
        <Button type="button" disabled={!ready} onClick={() => setSeen(now)}>
          Preview
        </Button>
      )}
      {open && (
        <section className="border-line w-full space-y-3 rounded-md border p-4 text-sm">
          <h3 className="font-semibold">Check before sending</h3>
          <dl className="space-y-1">
            {row("Email to", to.join(", "))}
            {row("Company", company)}
            {row("Bill to", billTo.join("\n"))}
            {row("Course", course)}
            {row("Amount", `${pax} pax x ${rm(amount)} = ${rm(amount * pax)}`)}
            {row("Bukku product", name)}
          </dl>
          <p className="text-ink-muted">
            Nothing has been sent. Confirm makes the quotation in Bukku and
            emails it at once.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={pending}>
              {pending ? "Sending…" : label}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => setSeen("")}
            >
              Back
            </Button>
          </div>
        </section>
      )}
      <Say state={state} />
    </form>
  );
}

export function MarkPaid({
  id,
  version,
  today,
}: {
  id: string;
  version: number;
  today: string;
}) {
  const [state, action, pending] = useActionState<RowState, FormData>(
    markPaidAction,
    {},
  );
  return (
    <form action={action} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="version" value={version} />
      <label className="text-xs font-medium">
        Money arrived on
        <Input type="date" name="paidOn" defaultValue={today} max={today} />
      </label>
      <Button type="submit" variant="outline" disabled={pending}>
        {pending ? "Saving…" : "Mark paid"}
      </Button>
      <Say state={state} />
    </form>
  );
}

export function CopyLink({
  classes,
}: {
  classes: { code: string; label: string }[];
}) {
  const [code, setCode] = useState("");
  const [copied, setCopied] = useState("");
  const copy = async () => {
    const url = `${location.origin}/quotation/${encodeURIComponent(code)}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied("Link copied.");
    } catch {
      setCopied(url);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select
        aria-label="Class"
        value={code}
        onChange={(e) => {
          setCode(e.target.value);
          setCopied("");
        }}
        className="border-line-strong bg-surface h-9 max-w-full rounded-md border px-2 text-sm"
      >
        <option value="">Choose a class…</option>
        {classes.map((c) => (
          <option key={c.code} value={c.code}>
            {c.label}
          </option>
        ))}
      </select>
      <Button type="button" variant="outline" disabled={!code} onClick={copy}>
        Copy quotation link
      </Button>
      <span role="status" className="text-sm break-all">
        {copied}
      </span>
    </div>
  );
}

export function EditCompany({
  id,
  version,
  billing,
}: {
  id: string;
  version: number;
  billing: Record<
    "companyName" | "street" | "postcode" | "city" | "state" | "billingEmail",
    string
  >;
}) {
  const [state, action, pending] = useActionState<RowState, FormData>(
    companyAction,
    {},
  );
  const [values, setValues] = useState(billing);
  const fields = [
    ["companyName", "Company name"],
    ["street", "Billing address"],
    ["postcode", "Postcode"],
    ["city", "City"],
    ["state", "State"],
    ["billingEmail", "Email for the invoice"],
  ] as const;
  return (
    <form action={action} className="flex max-w-md flex-col gap-2">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="version" value={version} />
      {fields.map(([key, label]) => (
        <label key={key} className="text-xs font-medium">
          {label}
          <Input
            name={key}
            value={values[key]}
            onChange={(e) => setValues({ ...values, [key]: e.target.value })}
          />
        </label>
      ))}
      <Button type="submit" variant="outline" disabled={pending}>
        {pending ? "Saving…" : "Save company details"}
      </Button>
      <Say state={state} />
    </form>
  );
}
