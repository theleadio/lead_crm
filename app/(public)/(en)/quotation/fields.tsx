"use client";

import { useState } from "react";
import type { FormState } from "./actions";

export const box =
  "border-line-strong bg-surface w-full rounded-md border px-3 py-2 text-base focus-visible:outline-2 focus-visible:outline-focus-ring aria-[invalid=true]:border-danger";

export function Field({
  state,
  name,
  label,
  ...input
}: {
  state: FormState;
  name: string;
  label: string;
} & React.InputHTMLAttributes<HTMLInputElement>) {
  // A red message goes once its box is changed; the next save checks again.
  const [changedAfter, setChangedAfter] = useState<FormState | null>(null);
  const error = changedAfter === state ? undefined : state.fields?.[name];
  return (
    <div data-field={name} className="flex flex-col gap-1 text-sm">
      <label className="flex flex-col gap-1 font-medium">
        {label}
        <input
          {...input}
          name={name}
          onChange={(e) => {
            setChangedAfter(state);
            input.onChange?.(e);
          }}
          // After a mistake the form comes back filled in.
          defaultValue={state.values?.[name] ?? input.defaultValue}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${name}-error` : undefined}
          className={box}
        />
      </label>
      {error && (
        <span id={`${name}-error`} className="text-danger text-xs">
          {error}
        </span>
      )}
    </div>
  );
}

export function Note({ state }: { state: FormState }) {
  if (state.error)
    return (
      <p
        role="alert"
        className="border-danger bg-danger-soft text-danger rounded-md border px-4 py-3 text-sm"
      >
        {state.error}
      </p>
    );
  if (state.done)
    return (
      <p
        role="status"
        className="bg-surface-muted rounded-md px-4 py-3 text-sm"
      >
        {state.done}
      </p>
    );
  return null;
}
