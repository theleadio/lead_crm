"use client";

import { Pencil } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { versionHeaders } from "@/lib/api/version-headers";

// The IC number belongs to the person, so this saves through the person route
// and the change shows on every class they are in.
export function EditIcNumber({
  personId,
  version,
  icNumber,
}: {
  personId: string;
  version: number;
  icNumber: string | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");

  async function save() {
    const res = await fetch(`/api/people/${encodeURIComponent(personId)}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        ...versionHeaders(version),
      },
      body: JSON.stringify({ icNumber: text }),
    });
    if (!res.ok) {
      const error = (await res.json().catch(() => null))?.error;
      return (
        error?.fields?.icNumber ??
        error?.message ??
        "Couldn't save the IC number."
      );
    }
    setOpen(false);
    router.refresh();
  }

  return (
    <>
      <Button
        size="sm"
        className="-my-1"
        onClick={() => {
          setText(icNumber ?? "");
          setOpen(true);
        }}
      >
        <Pencil data-icon="inline-start" aria-hidden="true" />
        Edit IC
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="IC number"
        body={<p>Saved on the person, so it shows in every class they join.</p>}
        confirmLabel="Save IC number"
        cancelLabel="Cancel"
        tone="primary"
        canConfirm={text.trim() !== (icNumber ?? "")}
        onConfirm={save}
      >
        <Input
          aria-label="IC number"
          autoComplete="off"
          placeholder="900101-14-5678 or passport number"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </ConfirmDialog>
    </>
  );
}
