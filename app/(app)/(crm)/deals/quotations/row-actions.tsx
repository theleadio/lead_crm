"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { markPaidAction, sendAction, type RowState } from "./actions";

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
}: {
  id: string;
  version: number;
  unit: string;
  product: string;
  copyTo: string;
  products: string[];
  label: string;
}) {
  const [state, action, pending] = useActionState<RowState, FormData>(
    sendAction,
    {},
  );
  const [price, setPrice] = useState(unit);
  const [name, setName] = useState(products.includes(product) ? product : "");
  return (
    <form action={action} className="flex flex-wrap items-end gap-2">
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
          defaultValue={copyTo}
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
      <Button type="submit" disabled={pending}>
        {pending ? "Sending…" : label}
      </Button>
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
