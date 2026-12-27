"use client";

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
