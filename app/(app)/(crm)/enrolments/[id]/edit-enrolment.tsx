"use client";

import { Pencil } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { AddPersonNow } from "@/components/new-person-fields";
import { PersonSearch } from "@/components/person-search";
import { Toast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { versionHeaders } from "@/lib/api/version-headers";
import type { EnrolmentDetail } from "@/lib/enrolments/types";

type Booker = { id: string; name: string } | null;

// The one Edit button on the enrolment (22 Dec 2026). Each role sees only the
// fields it may change, only changed fields are sent, and the server saves all
// of them or none.
export function EditEnrolment({
  enrolment: e,
  canEditIc,
  canEditPrice,
  canWrite,
  canAddPerson = false,
}: {
  enrolment: Pick<
    EnrolmentDetail,
    | "id"
    | "version"
    | "personVersion"
    | "icNumber"
    | "bookerPersonId"
    | "bookerName"
    | "pricePaidMyr"
    | "remark"
  >;
  canEditIc: boolean;
  canEditPrice: boolean;
  // Booked by and remark.
  canWrite: boolean;
  // The People screen's rule: the Booked by search may add a new person.
  canAddPerson?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [ic, setIc] = useState("");
  const [booker, setBooker] = useState<Booker>(null);
  const [searching, setSearching] = useState(false);
  // What was typed when nobody was found: opens the add-a-person form.
  const [adding, setAdding] = useState<string | null>(null);
  const [price, setPrice] = useState("");
  const [reason, setReason] = useState("");
  const [remark, setRemark] = useState("");
  const [done, setDone] = useState<string | null>(null);

  function openDialog() {
    setIc(e.icNumber ?? "");
    setBooker(
      e.bookerPersonId
        ? { id: e.bookerPersonId, name: e.bookerName ?? "" }
        : null,
    );
    setSearching(false);
    setPrice(e.pricePaidMyr ?? "");
    setReason("");
    setRemark(e.remark ?? "");
    setOpen(true);
  }

  const priceChanged = price.trim() !== (e.pricePaidMyr ?? "");
  const body = {
    ...(ic.trim() !== (e.icNumber ?? "") && {
      ic: { icNumber: ic, personVersion: e.personVersion },
    }),
    ...((booker?.id ?? null) !== e.bookerPersonId && {
      bookerPersonId: booker?.id ?? null,
    }),
    ...(priceChanged && { price: { pricePaidMyr: price, reason } }),
    ...(remark.trim() !== (e.remark ?? "") && { remark }),
  };

  async function save() {
    const res = await fetch(`/api/enrolments/${encodeURIComponent(e.id)}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        ...versionHeaders(e.version),
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const error = (await res.json().catch(() => null))?.error;
      const fields = Object.values(error?.fields ?? {}).join(". ");
      return fields || error?.message || "Couldn't save the changes.";
    }
    setDone("Changes saved.");
    setOpen(false);
    router.refresh();
  }

  return (
    <>
      <Button onClick={openDialog}>
        <Pencil data-icon="inline-start" aria-hidden="true" />
        Edit
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Edit enrolment"
        body={<p>Status and class are changed with the buttons on the page.</p>}
        confirmLabel="Save changes"
        cancelLabel="Cancel"
        tone="primary"
        canConfirm={
          Object.keys(body).length > 0 &&
          (!priceChanged || Boolean(price.trim() && reason.trim()))
        }
        onConfirm={save}
      >
        {canEditIc && (
          <label className="block space-y-1 text-sm">
            <span>IC number</span>
            <Input
              autoComplete="off"
              placeholder="900101-14-5678 or passport number"
              value={ic}
              onChange={(ev) => setIc(ev.target.value)}
            />
            <span className="text-ink-muted block text-xs">
              Saved on the person, so it shows in every class they join.
            </span>
          </label>
        )}
        {canWrite && (
          <div
            role="group"
            aria-label="Booked by"
            className="space-y-1 text-sm"
          >
            <p>Booked by</p>
            {searching ? (
              <>
                {adding !== null ? (
                  <AddPersonNow
                    typed={adding}
                    onBack={() => setAdding(null)}
                    onCreated={(p) => {
                      setBooker({ id: p.id, name: p.fullName });
                      setAdding(null);
                      setSearching(false);
                    }}
                  />
                ) : (
                  <PersonSearch
                    onPick={(p) => {
                      setBooker({ id: p.id, name: p.fullName });
                      setSearching(false);
                    }}
                    onAddNew={canAddPerson ? setAdding : undefined}
                  />
                )}
                <button
                  type="button"
                  className="text-blue-ink underline"
                  onClick={() => setSearching(false)}
                >
                  Stop searching
                </button>
              </>
            ) : (
              <p className="flex gap-3">
                <span className={booker ? "font-semibold" : "text-ink-muted"}>
                  {booker ? booker.name : "Not set"}
                </span>
                <button
                  type="button"
                  className="text-blue-ink underline"
                  onClick={() => setSearching(true)}
                >
                  {booker ? "Change" : "Choose a person"}
                </button>
                {booker && (
                  <button
                    type="button"
                    className="text-blue-ink underline"
                    onClick={() => setBooker(null)}
                  >
                    Remove
                  </button>
                )}
              </p>
            )}
          </div>
        )}
        {canEditPrice && (
          <label className="block space-y-1 text-sm">
            <span>Price (MYR)</span>
            <Input
              inputMode="decimal"
              placeholder="e.g. 2800"
              value={price}
              onChange={(ev) => setPrice(ev.target.value)}
            />
            <span className="text-ink-muted block text-xs">
              Payments already recorded are not changed.
            </span>
          </label>
        )}
        {canEditPrice && priceChanged && (
          <label className="block space-y-1 text-sm">
            <span>Reason for the price change (required)</span>
            <Input
              placeholder="e.g. early-bird discount"
              value={reason}
              onChange={(ev) => setReason(ev.target.value)}
            />
          </label>
        )}
        {canWrite && (
          <label className="block space-y-1 text-sm">
            <span>Remark</span>
            <textarea
              rows={3}
              maxLength={500}
              placeholder="e.g. Can't come, wants to change dates"
              value={remark}
              onChange={(ev) => setRemark(ev.target.value)}
              className="border-line-strong bg-surface-sunken text-ink focus-visible:outline-focus-ring w-full rounded-sm border px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-2"
            />
          </label>
        )}
      </ConfirmDialog>
      <Toast message={done} onDismiss={() => setDone(null)} />
    </>
  );
}
