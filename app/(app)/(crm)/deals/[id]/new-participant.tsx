"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Picked = { id: string; fullName: string };

const FIELDS = [
  ["fullName", "Full name", "text"],
  ["email", "Email", "email"],
  ["phone", "Phone", "tel"],
  ["icNumber", "IC or passport number", "text"],
] as const;

// A participant who isn't in the CRM yet, added from the HRDC deal. The usual
// duplicate check runs on save; a match is offered instead of a second record.
export function NewParticipant({
  onPick,
  onCancel,
}: {
  onPick: (person: Picked) => void;
  onCancel: () => void;
}) {
  const [form, setForm] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [existing, setExisting] = useState<Picked | null>(null);

  async function save() {
    setSaving(true);
    setError(null);
    setExisting(null);
    try {
      const res = await fetch("/api/people", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fullName: "", ...form }),
      });
      const body = await res.json();
      if (res.ok) return onPick({ id: body.id, fullName: body.fullName });
      const e = body.error;
      setExisting(e?.existing ?? null);
      setError(
        (e?.existing
          ? "That email or phone number is already in the CRM."
          : Object.values(e?.fields ?? {})[0]?.toString()) ??
          e?.message ??
          "Couldn't add this person.",
      );
    } catch {
      setError("Couldn't save — check your connection.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="border-line space-y-2 rounded-md border p-3">
      {FIELDS.map(([key, label, type]) => (
        <label key={key} className="block text-sm">
          {label}
          <Input
            type={type}
            value={form[key] ?? ""}
            onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
          />
        </label>
      ))}
      {error && (
        <p role="alert" className="text-danger text-sm">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {existing && (
          <Button type="button" onClick={() => onPick(existing)}>
            Use {existing.fullName || "the existing person"}
          </Button>
        )}
        <Button
          type="button"
          variant={existing ? "outline" : "default"}
          disabled={saving}
          onClick={save}
        >
          {saving ? "Saving…" : "Save person"}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel}>
          Search instead
        </Button>
      </div>
    </div>
  );
}
