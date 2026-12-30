"use client";

import { useEffect, useState } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import type { LostReasonOption } from "@/lib/deals/types";

// Spec §9.5: a move to Lost needs a reason (§12.5, active reasons only).
// Required, none preselected. Cancel or Escape sends nothing. Mount with a
// key per card so the choice resets each time.
export function LostReasonDialog({
  dealId,
  personName,
  onCancel,
  onConfirm,
}: {
  dealId: string;
  personName: string;
  onCancel: () => void;
  onConfirm: (lostReasonId: string) => void;
}) {
  const [reasons, setReasons] = useState<LostReasonOption[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reasonId, setReasonId] = useState("");
  // What Lost will cancel, said before the press.
  const [warning, setWarning] = useState<string | null>(null);

  useEffect(() => {
    fetch(`/api/deals/${dealId}/company-quotation`)
      .then(async (res) => {
        if (!res.ok) throw new Error();
        const { data } = (await res.json()) as {
          data: { number: string | null }[];
        };
        if (!data.length) return setWarning("");
        const numbers = data.flatMap((q) => q.number ?? []);
        setWarning(
          "Its unpaid company quotation is cancelled too, and the company's link stops working." +
            (numbers.length
              ? ` Void ${numbers.join(" and ")} in Bukku by hand.`
              : ""),
        );
      })
      .catch(() =>
        setWarning(
          "An unpaid company quotation on this deal is cancelled too.",
        ),
      );
  }, [dealId]);

  useEffect(() => {
    fetch("/api/lost-reasons")
      .then(async (res) => {
        const body = await res.json();
        if (res.ok) setReasons(body.data);
        else setLoadError(body.error?.message ?? "Couldn't load lost reasons.");
      })
      .catch(() =>
        setLoadError("Couldn't load lost reasons — check your connection."),
      );
  }, []);

  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => !open && onCancel()}
      title="Mark deal as lost"
      body={
        <>
          <p>Why was the deal with {personName} lost?</p>
          {warning && <p className="mt-2 font-medium">{warning}</p>}
        </>
      }
      confirmLabel="Mark lost"
      cancelLabel="Keep deal open"
      canConfirm={Boolean(reasonId) && warning !== null}
      onConfirm={async () => onConfirm(reasonId)}
    >
      {loadError ? (
        <p role="alert" className="text-danger text-sm">
          {loadError}
        </p>
      ) : (
        <select
          aria-label="Lost reason"
          required
          value={reasonId}
          disabled={!reasons}
          onChange={(e) => setReasonId(e.target.value)}
          className="border-line-strong bg-surface-sunken text-ink focus-visible:outline-focus-ring h-9 w-full rounded-sm border px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          <option value="">{reasons ? "Pick a reason" : "Loading…"}</option>
          {reasons?.map((r) => (
            <option key={r.id} value={r.id}>
              {r.labelEn}
            </option>
          ))}
        </select>
      )}
    </ConfirmDialog>
  );
}
