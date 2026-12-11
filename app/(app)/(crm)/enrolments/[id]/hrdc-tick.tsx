"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { versionHeaders } from "@/lib/api/version-headers";

// "HRDC submitted" tick (11 Dec 2026). For an unpaid person whose HRDC claim
// is in: the seat bar shows them as "HRDC reserved" instead of "pending".
// Neither counts as sold, and both already hold a seat.
export function HrdcTick({
  id,
  version,
  checked,
}: {
  id: string;
  version: number;
  checked: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function toggle(next: boolean) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/enrolments/${encodeURIComponent(id)}/hrdc`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...versionHeaders(version),
          },
          body: JSON.stringify({ hrdcSubmitted: next }),
        },
      );
      if (!res.ok) {
        const payload = await res.json().catch(() => null);
        setError(payload?.error?.message ?? "Couldn't save this change.");
        return;
      }
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="flex flex-col gap-1">
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={checked}
          disabled={busy}
          onChange={(e) => toggle(e.target.checked)}
        />
        HRDC submitted (shows as HRDC reserved)
      </label>
      {error && (
        <span role="alert" className="text-destructive text-xs">
          {error}
        </span>
      )}
    </span>
  );
}
