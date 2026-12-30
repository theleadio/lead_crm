"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";

// Picking the class is enough: no second button.
export function ClassPick({
  classes,
  value,
  fromDeal,
}: {
  classes: { code: string; label: string }[];
  value: string;
  fromDeal: string | null;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <label className="block text-sm font-medium">
      Class
      <select
        value={value}
        disabled={pending}
        onChange={(e) => {
          const query = new URLSearchParams({
            class: e.target.value,
            ...(fromDeal && { deal: fromDeal }),
          });
          start(() => router.push(`/deals/quotations/new?${query}`));
        }}
        className="border-line-strong bg-surface mt-1 block h-11 w-full rounded-md border px-2"
      >
        <option value="">Pick a class</option>
        {classes.map((c) => (
          <option key={c.code} value={c.code}>
            {c.label}
          </option>
        ))}
      </select>
    </label>
  );
}
