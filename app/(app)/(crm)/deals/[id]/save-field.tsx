"use client";

import { useState } from "react";
import { DateField } from "@/components/date-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

// One value edited where it is shown: Save appears once it differs from what
// is stored. `onSave` returns an error message, or nothing on success. Give it
// a `key` of the stored value, so a saved change becomes the new start.
export function SaveField({
  id,
  label,
  value,
  type = "text",
  placeholder,
  hideLabel,
  onSave,
}: {
  id: string;
  label: string;
  value: string;
  type?: "text" | "email" | "tel" | "date" | "number";
  placeholder?: string;
  hideLabel?: boolean;
  onSave: (value: string) => Promise<string | void>;
}) {
  const [draft, setDraft] = useState(value);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changed = draft.trim() !== value;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!changed || saving) return;
    setSaving(true);
    setError(null);
    const message = await onSave(draft.trim()).catch(
      () => "Couldn't save — check your connection.",
    );
    if (message) setError(message);
    setSaving(false);
  }

  return (
    <form onSubmit={submit} noValidate className="min-w-0 space-y-1 text-sm">
      <label
        htmlFor={id}
        className={hideLabel ? "sr-only" : "text-ink-muted text-xs"}
      >
        {label}
      </label>
      <div className="flex flex-wrap items-center gap-2">
        {type === "date" ? (
          <DateField
            id={id}
            value={draft}
            onChange={setDraft}
            className="flex-1"
          />
        ) : (
          <Input
            id={id}
            type={type}
            min={type === "number" ? 1 : undefined}
            value={draft}
            placeholder={placeholder}
            className="min-w-36 flex-1"
            onChange={(e) => setDraft(e.target.value)}
          />
        )}
        {changed && (
          <Button type="submit" disabled={saving}>
            {saving ? "Saving…" : "Save"}
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-danger text-xs">
          {error}
        </p>
      )}
    </form>
  );
}

// A detail that is already on somebody else's record.
export type Taken = { field: "email" | "phone"; name: string };
export const takenBy = (e: {
  fields?: object;
  existing?: { fullName: string };
}): Taken => ({
  field: "phone" in (e.fields ?? {}) ? "phone" : "email",
  name: e.existing?.fullName || "another person",
});

// PATCH one record. Returns the error to show, or the saved record.
export async function patchRecord<T>(
  url: string,
  headers: Record<string, string>,
  body: object,
): Promise<{ error: string; taken?: Taken } | { saved: T }> {
  const res = await fetch(url, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (res.ok) return { saved: data as T };
  // A duplicate's own message names the record it belongs to.
  const e = data?.error;
  return {
    // Which detail is already someone else's.
    ...(e?.code === "duplicate" && {
      taken: takenBy(e),
    }),
    error:
      (e?.code === "duplicate"
        ? e.message
        : Object.values(e?.fields ?? {})[0]?.toString()) ??
      e?.message ??
      "Couldn't save.",
  };
}

// The server's own words for what went wrong.
export const messageOf = async (
  res: Response,
  fallback: string,
): Promise<string> => {
  const e = (await res.json().catch(() => null))?.error;
  return (
    Object.values(e?.fields ?? {})[0]?.toString() ?? e?.message ?? fallback
  );
};
