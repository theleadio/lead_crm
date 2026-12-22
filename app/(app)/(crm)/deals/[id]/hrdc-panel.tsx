"use client";

import { useState } from "react";
import { PdfUpload } from "@/components/pdf-upload";
import { Panel } from "@/components/detail-kit";
import { versionHeaders } from "@/lib/api/version-headers";
import type { DealDetail, HrdcTickState } from "@/lib/deals/types";
import { formatDate } from "@/lib/format/date";

// The paperwork on an HRDC deal, in the order it happens. "Money in" is the
// deal's last stage, so ticking it is a stage move and is not stored twice.
export function HrdcPanel({
  deal,
  canWrite,
  canConfirmMoney,
  onChanged,
  onNotice,
}: {
  deal: DealDetail;
  canWrite: boolean;
  // Finance and super admin: the claim and the money are theirs to confirm.
  canConfirmMoney: boolean;
  onChanged: () => void;
  onNotice: (message: React.ReactNode) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const moneyIn = deal.stage === "won";

  async function post(
    path: string,
    body: object,
    done: string,
    headers?: Record<string, string>,
  ) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/deals/${encodeURIComponent(deal.id)}/${path}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", ...headers },
          body: JSON.stringify(body),
        },
      );
      if (!res.ok) {
        const e = (await res.json().catch(() => null))?.error;
        setError(
          Object.values(e?.fields ?? {})[0]?.toString() ??
            e?.message ??
            "Couldn't save this tick.",
        );
        return;
      }
      onNotice(done);
      onChanged();
    } catch {
      setError("Couldn't save — check your connection.");
    } finally {
      setBusy(false);
    }
  }

  const tick = (name: "jd14" | "claimed", label: string) => (on: boolean) =>
    post(
      "hrdc",
      { tick: name, on },
      on ? `${label}: ticked.` : `${label}: unticked.`,
      versionHeaders(deal.version),
    );

  return (
    <Panel title="HRDC checklist">
      <div className="space-y-2">
        <PdfUpload
          label="Quotation"
          endpoint={`/api/deals/${deal.id}/quotation`}
          hasFile={deal.hrdc.hasQuotation}
          canWrite={canWrite}
          onSaved={() => {
            onNotice("Quotation saved.");
            onChanged();
          }}
        />
        <Tick
          label="JD14 received"
          state={deal.hrdc.jd14}
          checked={deal.hrdc.jd14 !== null}
          disabled={busy || !canWrite}
          onChange={tick("jd14", "JD14 received")}
        />
        <Tick
          label="HRDC claim submitted"
          state={deal.hrdc.claimed}
          checked={deal.hrdc.claimed !== null}
          disabled={busy || !canConfirmMoney}
          onChange={tick("claimed", "HRDC claim submitted")}
        />
        <Tick
          label="Money in"
          state={moneyIn && deal.wonAt ? { at: deal.wonAt, by: null } : null}
          checked={moneyIn}
          disabled={busy || !canConfirmMoney}
          onChange={(on) =>
            post(
              "stage",
              { toStage: on ? "won" : "claim" },
              on ? "Moved to Money in." : "Moved back to Claim.",
            )
          }
        />
      </div>
      {!canConfirmMoney && (
        <p className="text-ink-muted mt-2 text-xs">
          Finance ticks the claim and the money.
        </p>
      )}
      {error && (
        <p role="alert" className="text-danger mt-2 text-sm">
          {error}
        </p>
      )}
    </Panel>
  );
}

function Tick({
  label,
  state,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  state: HrdcTickState | null;
  checked: boolean;
  disabled: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>{label}</span>
      {state && (
        <span className="text-ink-muted ml-auto text-xs">
          {formatDate(state.at)}
          {state.by && `, by ${state.by}`}
        </span>
      )}
    </label>
  );
}
