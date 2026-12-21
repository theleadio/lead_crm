"use client";

import { Pencil } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Toast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { versionHeaders } from "@/lib/api/version-headers";
import { formatMoneyMyr } from "@/lib/format/money";

// Edit price paid, for special discounts (18 Dec 2026). The reason is
// required: it is all the audit row has to say why the price moved.
export function EditPrice({
  id,
  version,
  pricePaidMyr,
}: {
  id: string;
  version: number;
  pricePaidMyr: string | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [price, setPrice] = useState("");
  const [reason, setReason] = useState("");
  const [done, setDone] = useState<string | null>(null);

  function openDialog() {
    setPrice(pricePaidMyr ?? "");
    setReason("");
    setOpen(true);
  }

  async function save() {
    const res = await fetch(`/api/enrolments/${encodeURIComponent(id)}/price`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...versionHeaders(version),
      },
      body: JSON.stringify({ pricePaidMyr: price, reason }),
    });
    if (!res.ok)
      return (
        (await res.json().catch(() => null))?.error?.message ??
        "Couldn't change the price."
      );
    setDone(`Price paid is now ${formatMoneyMyr(price.trim())}.`);
    setOpen(false);
    router.refresh();
  }

  return (
    <>
      <Button size="sm" className="-my-1" onClick={openDialog}>
        <Pencil data-icon="inline-start" aria-hidden="true" />
        Edit price
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Change price paid"
        body={
          <p>
            For a special discount or a price agreed with the customer. Payments
            already recorded are not changed.
          </p>
        }
        confirmLabel="Save price"
        cancelLabel="Keep price"
        tone="primary"
        canConfirm={Boolean(price.trim() && reason.trim())}
        onConfirm={save}
      >
        <Input
          aria-label="Price paid (MYR)"
          inputMode="decimal"
          placeholder="Price paid (MYR), e.g. 2800"
          value={price}
          onChange={(e) => setPrice(e.target.value)}
        />
        <Input
          aria-label="Reason for the change"
          placeholder="Reason (required), e.g. early-bird discount"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </ConfirmDialog>
      <Toast message={done} onDismiss={() => setDone(null)} />
    </>
  );
}
