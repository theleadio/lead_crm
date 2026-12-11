"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";

// One click merges one batch (25), so a request never runs long. Click again
// until none remain.
export function MergeButton({ total }: { total: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function run() {
    if (
      !window.confirm(
        `Merge the next batch of up to 25 of ${total} pairs? This cannot be undone.`,
      )
    )
      return;
    setBusy(true);
    setMsg(null);
    const res = await fetch("/api/people/duplicates", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirm: true }),
    });
    setBusy(false);
    if (!res.ok) {
      setMsg("Could not merge. Nothing more was changed.");
      return;
    }
    const r = (await res.json()) as {
      merged: number;
      skipped: number;
      remaining: number;
    };
    setMsg(`Merged ${r.merged}, skipped ${r.skipped}, ${r.remaining} left.`);
    router.refresh();
  }

  return (
    <div className="flex items-center gap-3">
      <Button onClick={run} disabled={busy}>
        {busy ? "Merging…" : "Merge next 25"}
      </Button>
      {msg && <span className="text-ink-muted text-sm">{msg}</span>}
    </div>
  );
}
