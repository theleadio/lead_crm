"use client";

import { startTransition, useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  cancelAction,
  companyAction,
  markPaidAction,
  paxAction,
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

// Preview makes the quotation in Bukku and shows that document; only Confirm
// and send, under it, emails it.
export function CheckAndSend({
  id,
  version,
  unit,
  product,
  copyTo,
  products,
  emails,
  preview,
  canSend,
}: {
  // False: may preview and read, not set the price or send.
  canSend: boolean;
  id: string;
  version: number;
  unit: string;
  product: string;
  copyTo: string;
  products: string[];
  emails: string[];
  preview: { number: string; unit: string; product: string } | null;
}) {
  const [state, action, pending] = useActionState<RowState, FormData>(
    sendAction,
    {},
  );
  const [price, setPrice] = useState(preview?.unit ?? unit);
  const first = preview?.product || product;
  const [name, setName] = useState(products.includes(first) ? first : "");
  const [copy, setCopy] = useState(copyTo);
  // A changed price or product needs a new document, so a new preview.
  const open =
    preview !== null &&
    (!canSend ||
      (Number(price) === Number(preview.unit) && name === preview.product));
  const ready = Number(price) > 0 && name !== "";
  const to = [...new Set([...emails, copy.trim().toLowerCase()])].filter(
    Boolean,
  );
  const src = `/api/quotations/${id}/pdf?n=${encodeURIComponent(preview?.number ?? "")}`;

  return (
    <form
      // Not `action`: React resets the form after one, which left the product
      // list showing "Choose…" and Confirm without a product.
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(
          e.currentTarget,
          (e.nativeEvent as SubmitEvent).submitter,
        );
        startTransition(() => action(data));
      }}
      // Enter in a box must neither send nor make a quotation in Bukku.
      onKeyDown={(e) => {
        if (e.key === "Enter" && e.target instanceof HTMLInputElement)
          e.preventDefault();
      }}
      className="flex flex-wrap items-end gap-2"
    >
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="version" value={version} />
      {canSend ? (
        <>
          <label className="flex flex-col gap-1 text-xs font-medium">
            Price per pax (RM)
            <Input
              name="unitPrice"
              inputMode="decimal"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              className="w-32"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium">
            Also copy to
            <Input
              name="copyTo"
              type="email"
              value={copy}
              onChange={(e) => setCopy(e.target.value)}
              className="w-52"
            />
          </label>
        </>
      ) : (
        <input type="hidden" name="unitPrice" value={unit} />
      )}
      {(canSend || !preview) && (
        <label className="flex flex-col gap-1 text-xs font-medium">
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
      )}
      {state.existing && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="useQuoteId" value={state.existing.id} />
          Use {state.existing.number} instead of making a new one
        </label>
      )}
      {!open && (
        <>
          <Button
            type="submit"
            size="lg"
            className="w-full"
            name="intent"
            value="preview"
            disabled={!ready || pending}
          >
            {pending ? "Making…" : "Preview"}
          </Button>
          <p className="text-ink-muted w-full text-sm">
            Preview makes the quotation in Bukku. Nothing is emailed.
            {preview && ` Void ${preview.number} in Bukku afterwards.`}
          </p>
        </>
      )}
      {open && (
        <section className="border-line w-full space-y-3 rounded-md border p-4 text-sm">
          <h3 className="font-semibold">
            {canSend
              ? `Check ${preview.number} before sending`
              : `${preview.number}, not sent yet`}
          </h3>
          <input type="hidden" name="expect" value={preview.number} />
          <iframe
            // Fit to the width, without the thumbnail strip.
            src={`${src}#view=FitH&navpanes=0`}
            title={`Quotation ${preview.number}`}
            className="border-line h-72 w-full rounded-md border sm:h-[36rem]"
          />
          <p>
            <a href={src} target="_blank" className="underline">
              Open the quotation in a new tab
            </a>
          </p>
          <p>Email to: {to.join(", ")}</p>
          {canSend ? (
            <>
              <p className="text-ink-muted">
                Nothing has been sent. To correct it, edit the company details
                or the price, preview again, and void {preview.number} in Bukku.
              </p>
              <Button
                type="submit"
                size="lg"
                className="w-full"
                disabled={pending}
              >
                {pending ? "Working…" : "Confirm and send"}
              </Button>
            </>
          ) : (
            <p className="text-ink-muted">
              Nothing has been sent. Finance or the named sender sends it.
            </p>
          )}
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
      <label className="flex flex-col gap-1 text-xs font-medium">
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
        <label key={key} className="flex flex-col gap-1 text-xs font-medium">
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

export function CopyPayLink({ token }: { token: string }) {
  const [said, setSaid] = useState("");
  const copy = async () => {
    const url = `${location.origin}/quotation/view/${token}`;
    try {
      await navigator.clipboard.writeText(url);
      setSaid("Link copied.");
    } catch {
      setSaid(url);
    }
  };
  return (
    <div className="space-y-1">
      <Button type="button" size="lg" className="w-full" onClick={copy}>
        Copy payment link
      </Button>
      <p role="status" className="text-sm break-all">
        {said}
      </p>
    </div>
  );
}

// Both open a box first: nothing changes on the first press.
export function ChangeOrCancel({
  id,
  version,
  pax,
  number,
  bukkuNumber,
  canChange,
}: {
  id: string;
  version: number;
  pax: number;
  // The one the company has, if any.
  number: string | null;
  bukkuNumber: string | null;
  // False: may cancel, not change the pax.
  canChange: boolean;
}) {
  const [ask, setAsk] = useState<"pax" | "cancel" | null>(null);
  const [value, setValue] = useState(String(pax));
  const [paxState, changePax, changing] = useActionState<RowState, FormData>(
    paxAction,
    {},
  );
  const [cancelState, cancel, cancelling] = useActionState<RowState, FormData>(
    cancelAction,
    {},
  );
  const hidden = (
    <>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="version" value={version} />
    </>
  );
  return (
    <div className="space-y-2">
      {!ask && (
        <div className="flex flex-wrap gap-2">
          {canChange && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setAsk("pax")}
            >
              Change pax
            </Button>
          )}
          <Button
            type="button"
            variant="destructive"
            size="sm"
            onClick={() => setAsk("cancel")}
          >
            Cancel quotation
          </Button>
        </div>
      )}
      {ask === "pax" && (
        <form
          action={changePax}
          className="border-line space-y-2 rounded-md border p-3 text-sm"
        >
          {hidden}
          <label className="flex flex-col gap-1 font-medium">
            New number of pax
            <Input
              name="pax"
              inputMode="numeric"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              className="w-32"
            />
          </label>
          <p className="text-ink-muted">
            The price follows our usual price for that number. You preview the
            new quotation before anything is sent, and the company can&apos;t
            pay until then.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={changing}>
              {changing ? "Changing…" : "Change the pax"}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setAsk(null)}
            >
              Keep it as it is
            </Button>
          </div>
          <Say state={paxState} />
        </form>
      )}
      {ask === "cancel" && (
        <form
          action={cancel}
          className="border-line space-y-2 rounded-md border p-3 text-sm"
        >
          {hidden}
          <p className="font-medium">
            Cancel {number ?? bukkuNumber ?? "this quotation"}?
          </p>
          <p className="text-ink-muted">
            The company&apos;s link stops working. Nothing is emailed.
            {(number || bukkuNumber) && " You still void it in Bukku by hand."}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="destructive" disabled={cancelling}>
              {cancelling ? "Cancelling…" : "Yes, cancel it"}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setAsk(null)}
            >
              Keep it
            </Button>
          </div>
          <Say state={cancelState} />
        </form>
      )}
    </div>
  );
}
