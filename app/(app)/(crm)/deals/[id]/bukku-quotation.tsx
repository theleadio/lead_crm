"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { versionHeaders } from "@/lib/api/version-headers";
import { formatMoneyMyr } from "@/lib/format/money";
import type { QuotationDraft } from "@/lib/deals/hrdc-bukku";
import type { DealDetail } from "@/lib/deals/types";
import { formatDate } from "@/lib/format/date";

type Saved = { number: string; pdf: boolean; total: string; differs: boolean };

// The quotation in Bukku: its number and link once there is one, and for
// Finance the button that makes it.
export function BukkuQuotation({
  deal,
  canCreate,
  onChanged,
  onSaved,
}: {
  deal: DealDetail;
  canCreate: boolean;
  // Loads the deal again: a try that failed may have changed it too.
  onChanged: () => void;
  onSaved: (message: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { quote, hasQuotation } = deal.hrdc;

  async function save(quoteId: number | null) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/deals/${deal.id}/bukku-quotation`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...versionHeaders(deal.version),
        },
        body: JSON.stringify({ quoteId }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(body?.error?.message ?? "Couldn't reach Bukku.");
        onChanged();
        return;
      }
      const saved = body as Saved;
      setOpen(false);
      onSaved(
        [
          `Quotation ${saved.number} is on this deal.`,
          !saved.pdf &&
            "Its PDF couldn't be fetched, so the grant email will carry the link.",
          saved.differs &&
            `Its total in Bukku is ${formatMoneyMyr(saved.total)}, not this deal's Value.`,
        ]
          .filter(Boolean)
          .join(" "),
      );
    } catch {
      setError(
        "Lost the connection. Close this and open it again: the quotation may have been made.",
      );
      onChanged();
    } finally {
      setBusy(false);
    }
  }

  if (!quote && !canCreate) return null;
  return (
    <div className="space-y-1 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        {quote ? (
          <span>
            In Bukku:{" "}
            {quote.link ? (
              <a
                href={quote.link}
                target="_blank"
                rel="noreferrer"
                className="text-blue-ink underline"
              >
                {quote.number}
              </a>
            ) : (
              quote.number
            )}
          </span>
        ) : (
          <span className="text-ink-muted">Not in Bukku yet</span>
        )}
        {canCreate && (
          <Button
            type="button"
            variant="outline"
            className="ml-auto"
            disabled={busy}
            onClick={() => {
              setError(null);
              if (quote) void save(quote.id);
              else setOpen(true);
            }}
          >
            {!quote
              ? "Create quotation"
              : busy
                ? "Getting the PDF…"
                : hasQuotation
                  ? "Get the PDF again"
                  : "Get the PDF"}
          </Button>
        )}
      </div>
      {error && !open && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      {open && (
        <CreateDialog
          dealId={deal.id}
          busy={busy}
          error={error}
          onClose={() => setOpen(false)}
          onSave={save}
        />
      )}
    </div>
  );
}

// Mounted only while open, so each opening asks Bukku afresh.
function CreateDialog({
  dealId,
  busy,
  error,
  onClose,
  onSave,
}: {
  dealId: string;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (quoteId: number | null) => void;
}) {
  const [draft, setDraft] = useState<QuotationDraft | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let ignore = false;
    fetch(`/api/deals/${dealId}/bukku-quotation`)
      .then(async (res) => {
        const body = await res.json();
        if (ignore) return;
        if (!res.ok) throw new Error(body.error?.message);
        setDraft(body);
      })
      .catch((e: Error) => {
        if (!ignore) setLoadError(e.message || "Couldn't reach Bukku.");
      });
    return () => {
      ignore = true;
    };
  }, [dealId]);

  const shown = error ?? loadError;
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Create the quotation in Bukku</DialogTitle>
          <DialogDescription>
            Check it first. Nothing is sent to the company yet.
          </DialogDescription>
        </DialogHeader>
        {!draft && !shown && (
          <p className="text-ink-muted text-sm">Asking Bukku…</p>
        )}
        {draft && draft.missing.length > 0 && (
          <ul className="bg-danger-soft text-danger list-disc rounded-md p-3 pl-8 text-sm">
            {draft.missing.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        )}
        {draft && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-ink-muted">Company</dt>
            <dd>
              {draft.company || "Not set"}
              {draft.company && !draft.known && (
                <span className="text-warning block text-xs">
                  Not in Bukku by this name, so it is added as a new customer.
                </span>
              )}
              {draft.noRegNo && (
                <span className="text-ink-muted block text-xs">
                  No registration number. Add it on the company&apos;s page if
                  you have it.
                </span>
              )}
            </dd>
            <dt className="text-ink-muted">Address</dt>
            <dd className="whitespace-pre-line">
              {draft.address ?? "None: add it on the company's page"}
            </dd>
            <dt className="text-ink-muted">Course</dt>
            <dd>{draft.title || "Not set"}</dd>
            <dt className="text-ink-muted">Price</dt>
            <dd>
              {formatMoneyMyr(draft.unitPrice)} × {draft.headcount}
            </dd>
            <dt className="text-ink-muted">Total, with SST</dt>
            <dd className="font-semibold">{formatMoneyMyr(draft.total)}</dd>
          </dl>
        )}
        {draft && draft.existing.length > 0 && (
          <div className="border-line space-y-2 rounded-md border p-3 text-sm">
            <p>
              Bukku already has these for this company. Is one of them for this
              deal?
            </p>
            <ul className="space-y-2">
              {draft.existing.map((q) => (
                <li key={q.id} className="flex flex-wrap items-center gap-3">
                  <span>
                    {q.number}, {formatDate(q.date)}, {formatMoneyMyr(q.amount)}
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    className="ml-auto"
                    aria-label={`Use ${q.number}`}
                    disabled={busy}
                    onClick={() => onSave(q.id)}
                  >
                    Use this one
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {shown && (
          <p role="alert" className="text-danger text-sm">
            {shown}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={
              busy || Boolean(error) || !draft || draft.missing.length > 0
            }
            onClick={() => onSave(null)}
          >
            {busy ? "Working in Bukku…" : "Create quotation"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
