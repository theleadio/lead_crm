"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { versionHeaders } from "@/lib/api/version-headers";

// The Remark cell on the roster: click it, type, save. A note only; moving the
// student to another class is still Transfer on the enrolment.
export function EditRemark({
  id,
  version,
  personName,
  remark,
}: {
  id: string;
  version: number;
  personName: string;
  remark: string | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");

  async function save() {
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
    if (!res.ok)
      return (
        (await res.json().catch(() => null))?.error?.message ??
        "Couldn't save the remark."
      );
    setOpen(false);
    router.refresh();
  }

  return (
    <>
      <button
        type="button"
        aria-label={
          remark
            ? `Edit remark for ${personName}: ${remark}`
            : `Add remark for ${personName}`
        }
        className="hover:text-blue-ink focus-visible:outline-focus-ring cursor-pointer rounded-sm text-left focus-visible:outline-2 focus-visible:outline-offset-2"
        onClick={() => {
          setText(remark ?? "");
          setOpen(true);
        }}
      >
        {remark ?? "Add remark"}
      </button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={`Remark for ${personName}`}
        body={
          <p>A note for staff. It does not change the seat or the class.</p>
        }
        confirmLabel="Save remark"
        cancelLabel="Cancel"
        tone="primary"
        canConfirm={text.trim() !== (remark ?? "")}
        onConfirm={save}
      >
        <textarea
          aria-label="Remark"
          rows={4}
          maxLength={500}
          placeholder="e.g. Can't come, wants to change dates"
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="border-line-strong bg-surface-sunken text-ink focus-visible:outline-focus-ring w-full rounded-sm border px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-2"
        />
      </ConfirmDialog>
    </>
  );
}
