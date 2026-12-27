"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export type NewPersonValue = { fullName: string; email: string; phone: string };

// What was typed into the search, put in the field it most likely belongs to.
export function startingFrom(typed: string) {
  const t = typed.trim();
  if (t.includes("@")) return { fullName: "", email: t, phone: "" };
  if (/^[+\d][\d\s()-]{5,}$/.test(t))
    return { fullName: "", email: "", phone: t };
  return { fullName: t, email: "", phone: "" };
}

// Name, email and phone for someone who is not in the CRM yet. Nothing is
// sent to them and no marketing consent is given by adding them here.
export function NewPersonFields({
  value,
  onChange,
  onBack,
  already,
  onUse,
}: {
  value: { fullName: string; email: string; phone: string };
  onChange: (next: { fullName: string; email: string; phone: string }) => void;
  onBack: () => void;
  already: { id: string; fullName: string; on: string } | null;
  onUse: (p: { id: string; fullName: string }) => void;
}) {
  return (
    <div className="space-y-2">
      <p className="text-sm">
        <span className="font-semibold">New person</span>{" "}
        <button
          type="button"
          className="text-blue-ink underline"
          onClick={onBack}
        >
          Search again
        </button>
      </p>
      <label className="block text-sm">
        Full name
        <Input
          value={value.fullName}
          onChange={(e) => onChange({ ...value, fullName: e.target.value })}
        />
      </label>
      <label className="block text-sm">
        Email
        <Input
          type="email"
          value={value.email}
          onChange={(e) => onChange({ ...value, email: e.target.value })}
        />
      </label>
      <label className="block text-sm">
        Phone
        <Input
          inputMode="tel"
          value={value.phone}
          onChange={(e) => onChange({ ...value, phone: e.target.value })}
        />
      </label>
      {already && (
        <p role="alert" className="text-sm">
          {already.fullName || "Someone"} already has this{" "}
          {already.on === "phone" ? "phone number" : "email"}.{" "}
          <button
            type="button"
            className="text-blue-ink underline"
            onClick={() => onUse(already)}
          >
            Use {already.fullName || "them"} for this deal
          </button>
        </p>
      )}
    </div>
  );
}

// Add a person on the spot, when nothing else needs creating with them (the
// booker of a seat, the payer of a payment). Same rules as the People
// screen: the server runs the duplicate check, so an email or phone that
// already belongs to someone offers that person instead of a second record.
// Adds no consent and sends nothing.
export function AddPersonNow({
  typed,
  onCreated,
  onBack,
}: {
  typed: string;
  onCreated: (p: { id: string; fullName: string }) => void;
  onBack: () => void;
}) {
  const [value, setValue] = useState<NewPersonValue>(() => startingFrom(typed));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [already, setAlready] = useState<{
    id: string;
    fullName: string;
    on: string;
  } | null>(null);

  async function add() {
    setSaving(true);
    setError(null);
    setAlready(null);
    try {
      const res = await fetch("/api/people", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName: value.fullName.trim(),
          ...(value.email.trim() && { email: value.email.trim() }),
          ...(value.phone.trim() && { phone: value.phone.trim() }),
        }),
      });
      const body = await res.json().catch(() => null);
      if (res.status === 409 && body?.error?.existing) {
        setAlready({
          ...body.error.existing,
          on: Object.keys(body.error.fields ?? {})[0] ?? "email",
        });
        return;
      }
      if (!res.ok) {
        setError(
          (Object.values(body?.error?.fields ?? {})[0] as string | undefined) ??
            body?.error?.message ??
            "Couldn't add this person.",
        );
        return;
      }
      onCreated({ id: body.id, fullName: body.fullName });
    } catch {
      setError("Couldn't save — check your connection.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-2">
      <NewPersonFields
        value={value}
        onChange={(next) => {
          setValue(next);
          setAlready(null);
          setError(null);
        }}
        onBack={onBack}
        already={already}
        onUse={onCreated}
      />
      {error && (
        <p role="alert" className="text-danger text-sm">
          {error}
        </p>
      )}
      <Button
        type="button"
        disabled={!value.fullName.trim() || saving}
        onClick={add}
      >
        {saving ? "Adding…" : "Add and use"}
      </Button>
    </div>
  );
}
