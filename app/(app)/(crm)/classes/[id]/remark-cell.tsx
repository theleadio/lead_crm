"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { versionHeaders } from "@/lib/api/version-headers";

// The Roster's Remark cell (22 Dec 2026): click to write or edit, Save or
// Enter keeps it. Read-only text for a viewer who may not write enrolments.
// Sits inside a row link, so every click here stops the row from opening.
export function RemarkCell({
  id,
  version,
  remark,
  canEdit,
}: {
  id: string;
  version: number;
  remark: string | null;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(remark ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/enrolments/${encodeURIComponent(id)}/remark`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...versionHeaders(version),
          },
          body: JSON.stringify({ remark: text }),
        },
      );
      if (!res.ok) {
        const payload = await res.json().catch(() => null);
        setError(payload?.error?.message ?? "Couldn't save this remark.");
        return;
      }
      setEditing(false);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  const stop = (e: React.SyntheticEvent) => e.stopPropagation();

  if (!canEdit) {
    return <span className="text-ink-muted">{remark ?? "—"}</span>;
  }

  if (!editing) {
    return (
      <button
        type="button"
        className="text-ink-muted hover:text-blue-ink max-w-64 text-left text-sm underline-offset-2 hover:underline"
        onClick={(e) => {
          stop(e);
          e.preventDefault();
          setText(remark ?? "");
          setEditing(true);
        }}
      >
        {remark ?? "Add remark"}
      </button>
    );
  }

  return (
    <span className="flex min-w-56 flex-col gap-1" onClick={stop}>
      <textarea
        aria-label="Remark"
        className="border-line bg-surface-raised w-full rounded-md border px-2 py-1 text-sm"
        rows={2}
        maxLength={500}
        value={text}
        disabled={busy}
        autoFocus
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            void save();
          }
          if (e.key === "Escape") setEditing(false);
        }}
      />
      <span className="flex gap-2 text-xs">
        <button
          type="button"
          className="text-blue-ink font-semibold"
          disabled={busy}
          onClick={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          Save
        </button>
        <button
          type="button"
          className="text-ink-muted"
          disabled={busy}
          onClick={(e) => {
            e.preventDefault();
            setEditing(false);
          }}
        >
          Cancel
        </button>
      </span>
      {error && (
        <span role="alert" className="text-destructive text-xs">
          {error}
        </span>
      )}
    </span>
  );
}
