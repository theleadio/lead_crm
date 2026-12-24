"use client";

import Link from "next/link";
import { useState } from "react";
import { PdfUpload } from "@/components/pdf-upload";
import { Panel } from "@/components/detail-kit";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { cn } from "cn";
import { versionHeaders } from "@/lib/api/version-headers";
import {
  stageLabel,
  type DealDetail,
  type DealUpdate,
  type HrdcTickState,
} from "@/lib/deals/types";
import { nextHrdcStep } from "@/lib/deals/hrdc-steps";
import { formatDate, formatDateRange } from "@/lib/format/date";
import { BukkuQuotation } from "./bukku-quotation";
import { CompanySelect } from "./company-select";
import { FormCompany } from "./form-company";
import { HrdcEmailDialog } from "./hrdc-email-dialog";
import { PasteDetails, type PastedCompany } from "./paste-details";
import { patchRecord, SaveField } from "./save-field";

// The whole HRDC job in the order it happens, done from here without leaving
// the deal (Zixuan, 22 Dec 2026). Filling a step in moves the stage by itself
// (advanceHrdc). "Money in" is the deal's last stage, so ticking it is a stage
// move and is not stored twice.
export function HrdcPanel({
  deal,
  canWrite,
  canWriteBrochure,
  canConfirmMoney,
  whatsappReady,
  bukkuReady,
  onChanged,
  onNotice,
}: {
  deal: DealDetail;
  canWrite: boolean;
  canWriteBrochure: boolean;
  // Finance and super admin: the claim and the money are theirs to confirm.
  canConfirmMoney: boolean;
  // WhatsApp sending is set up on this site.
  whatsappReady: boolean;
  // So is Bukku.
  bukkuReady: boolean;
  onChanged: () => void;
  onNotice: (message: React.ReactNode) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"email" | "whatsapp" | null>(null);
  const moneyIn = deal.stage === "won";
  const closed = moneyIn || deal.stage === "lost";
  const emailedAt = deal.hrdc.emailSentAt;
  const { brochureClass } = deal.hrdc;
  const [changingCompany, setChangingCompany] = useState(false);
  const [pastedCompany, setPastedCompany] = useState<PastedCompany | null>(
    null,
  );
  // The company from a pasted reply or the website form, until the deal has one.
  const { request } = deal.hrdc;
  const givenCompany =
    canConfirmMoney && !closed && !deal.company
      ? (pastedCompany ??
        (request?.companyName
          ? { name: request.companyName, address: request.companyAddress }
          : null))
      : null;

  // Its own tick is the stage, so it is never stored twice.
  const approved = ["approved", "claim", "won"].includes(deal.stage);
  const approvedAt = deal.stageHistory.find((h) => h.toStage === "approved");
  const participants = deal.enrolments.filter(
    (e) => !["cancelled", "refunded", "transferred"].includes(e.status),
  );
  const seats = participants.length;
  const done = [
    Boolean(
      deal.company &&
      deal.contact.email &&
      deal.headcount &&
      deal.fundingType === "hrdc",
    ),
    seats > 0 && seats >= (deal.headcount ?? 1),
    Boolean(deal.hrdc.hasQuotation || deal.hrdc.quote?.link) &&
      deal.hrdc.hasBrochure,
    Boolean(emailedAt),
    approved,
    deal.hrdc.jd14 !== null,
    deal.hrdc.claimed !== null,
    moneyIn,
  ];
  const next = nextHrdcStep(done, {
    closed,
    formWaiting: Boolean(deal.hrdc.request) && canConfirmMoney,
    company: Boolean(deal.company),
    emailed: Boolean(emailedAt),
    applied: deal.stage !== "new" || Boolean(deal.hrdcGrantRef),
  });
  const step = (i: number) => ({ n: i + 1, done: done[i], next: next === i });

  // Saves on the deal, and says so when that moved it on.
  async function saveDeal(patch: DealUpdate): Promise<string | void> {
    const r = await patchRecord<DealDetail>(
      `/api/deals/${deal.id}`,
      versionHeaders(deal.version),
      patch,
    );
    if ("error" in r) return r.error;
    onNotice(
      r.saved.stage === deal.stage
        ? "Saved."
        : `Saved. Moved to ${stageLabel(r.saved.pipeline, r.saved.stage)}.`,
    );
    onChanged();
  }

  async function saveContact(patch: object): Promise<string | void> {
    const r = await patchRecord(
      `/api/people/${deal.person.id}`,
      versionHeaders(deal.contact.version),
      patch,
    );
    if ("error" in r) return r.error;
    onNotice("Contact saved.");
    onChanged();
  }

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
      <ol className="divide-line divide-y">
        <Step {...step(0)} title="Company and contact">
          {canWrite && givenCompany && !changingCompany ? (
            <FormCompany
              key={givenCompany.name}
              {...givenCompany}
              pasted={Boolean(pastedCompany)}
              onSave={(companyId) => saveDeal({ companyId })}
              onOther={() => setChangingCompany(true)}
            />
          ) : canWrite && (!deal.company || changingCompany) ? (
            <>
              {givenCompany && (
                <button
                  type="button"
                  className="text-blue-ink text-xs underline"
                  onClick={() => setChangingCompany(false)}
                >
                  Back to {givenCompany.name}
                </button>
              )}
              <CompanySelect
                value={deal.company?.id ?? ""}
                currentName={deal.company?.name ?? null}
                removable={false}
                onChange={async (companyId) => {
                  setError(null);
                  const message = companyId
                    ? await saveDeal({ companyId })
                    : undefined;
                  if (message) setError(message);
                  else setChangingCompany(false);
                }}
              />
            </>
          ) : (
            <p className="text-sm">
              {deal.company?.name ?? "No company"}
              {canWrite && (
                <button
                  type="button"
                  className="text-blue-ink ml-2 text-xs underline"
                  onClick={() => setChangingCompany(true)}
                >
                  Change
                </button>
              )}
            </p>
          )}
          {canWrite ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <SaveField
                key={`email-${deal.contact.email}`}
                id="hrdc-contact-email"
                label={`Email of ${deal.person.name}`}
                type="email"
                value={deal.contact.email ?? ""}
                onSave={(email) => saveContact({ email })}
              />
              <SaveField
                key={`phone-${deal.contact.phone}`}
                id="hrdc-contact-phone"
                label="Phone"
                type="tel"
                value={deal.contact.phone ?? ""}
                onSave={(phone) => saveContact({ phone })}
              />
            </div>
          ) : (
            <p className="text-ink-muted text-sm">
              {deal.contact.email ?? "No email"},{" "}
              {deal.contact.phone ?? "no phone"}
            </p>
          )}
          {canWrite ? (
            <SaveField
              key={`headcount-${deal.headcount}`}
              id="hrdc-headcount"
              label="Headcount (how many people the company is sending)"
              type="number"
              value={deal.headcount ? String(deal.headcount) : ""}
              onSave={(v) => saveDeal({ headcount: v ? Number(v) : null })}
            />
          ) : (
            <p className="text-ink-muted text-sm">
              Headcount: {deal.headcount ?? "not set"}
            </p>
          )}
          {deal.fundingType !== "hrdc" && (
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <span className="text-warning">
                The funding type isn&apos;t HRDC, so the grant email can&apos;t
                be sent.
              </span>
              {canWrite && (
                <Button
                  type="button"
                  variant="outline"
                  className="ml-auto"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    setError(null);
                    const message = await saveDeal({
                      fundingType: "hrdc",
                    }).catch(() => "Couldn't save — check your connection.");
                    if (message) setError(message);
                    setBusy(false);
                  }}
                >
                  Set to HRDC
                </Button>
              )}
            </div>
          )}
        </Step>

        <Step {...step(1)} title="Participants">
          <p className="text-ink-muted text-sm">
            {seats} of {deal.headcount ?? "?"} participants added
          </p>
          {!seats && !deal.hrdc.request && !emailedAt && (
            <p className="text-ink-muted text-xs">
              Don&apos;t have them yet? Go on to the next step: the grant email
              can ask the company for them.
            </p>
          )}
          {seats > 0 && (
            <ul className="list-disc pl-5 text-sm">
              {participants.map((e) => (
                <li key={e.id}>
                  <Link
                    href={`/people/${e.personId}`}
                    className="text-blue-ink hover:underline"
                  >
                    {e.personName}
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {/* Finance and super admin add seats; the claim is theirs too. */}
          {canConfirmMoney && !closed && (
            <PasteDetails
              deal={deal}
              company={givenCompany}
              onCompany={setPastedCompany}
              onSaved={(message) => {
                onNotice(message);
                onChanged();
              }}
            />
          )}
        </Step>

        <Step {...step(2)} title="Quotation, brochure and user guide">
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
          <BukkuQuotation
            deal={deal}
            canCreate={canConfirmMoney && bukkuReady && !closed}
            onChanged={onChanged}
            onSaved={(message) => {
              onNotice(message);
              onChanged();
            }}
          />
          {brochureClass ? (
            <>
              <PdfUpload
                label="Brochure"
                endpoint={`/api/classes/${brochureClass.id}/brochure`}
                hasFile={deal.hrdc.hasBrochure}
                canWrite={canWriteBrochure}
                onSaved={() => {
                  onNotice("Brochure saved for this class.");
                  onChanged();
                }}
              />
              <p className="text-ink-muted text-xs">
                This brochure is for the class of{" "}
                {formatDateRange(
                  brochureClass.startDate,
                  brochureClass.endDate,
                )}
                {", shared by every HRDC deal for it."}
              </p>
            </>
          ) : (
            <p className="text-warning text-sm">
              This deal has no class yet. Press Edit to set it: each class has
              its own brochure.
            </p>
          )}
          {deal.course && (
            <>
              <PdfUpload
                label="User guide"
                endpoint={`/api/courses/${deal.course.id}/user-guide`}
                hasFile={deal.hrdc.hasUserGuide}
                canWrite={canWriteBrochure}
                onSaved={() => {
                  onNotice("User guide saved for this course.");
                  onChanged();
                }}
              />
              <p className="text-ink-muted text-xs">
                This user guide is for {deal.course.name}, shared by every HRDC
                deal for it.
              </p>
            </>
          )}
        </Step>

        <Step {...step(3)} title="Grant email">
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span>
              {emailedAt ? `Sent ${formatDate(emailedAt)}` : "Not sent"}
            </span>
            {canWrite && !closed && (
              <span className="ml-auto flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setDialog("email")}
                >
                  {emailedAt ? "Send again" : "Send email"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={!emailedAt || !whatsappReady}
                  title={
                    !whatsappReady
                      ? "WhatsApp sending isn't set up"
                      : !emailedAt
                        ? "Send the grant email first"
                        : undefined
                  }
                  onClick={() => setDialog("whatsapp")}
                >
                  WhatsApp reminder
                </Button>
              </span>
            )}
          </div>
        </Step>

        <Step {...step(4)}>
          {canWrite ? (
            <SaveField
              key={`grant-${deal.hrdcGrantRef}`}
              id="hrdc-grant-id"
              label="Grant ID (optional)"
              value={deal.hrdcGrantRef ?? ""}
              onSave={(v) => saveDeal({ hrdcGrantRef: v || null })}
            />
          ) : (
            <p className="text-sm">Grant ID: {deal.hrdcGrantRef ?? "—"}</p>
          )}
          <Tick
            label="Grant approved"
            state={
              approved && approvedAt
                ? { at: approvedAt.changedAt, by: approvedAt.changedBy }
                : null
            }
            checked={approved}
            // Later stages rest on it: move the deal back first.
            disabled={busy || !canWrite || closed || deal.stage === "claim"}
            onChange={(on) =>
              post(
                "stage",
                { toStage: on ? "approved" : "quotation_sent" },
                on
                  ? "Moved to Grant approved. Participants waiting for payment are now confirmed."
                  : "Moved back to Quotation sent.",
              )
            }
          />
          {!approved && !closed && (
            <p className="text-ink-muted text-xs">
              This also confirms the participants&apos; seats. Moving the deal
              back later doesn&apos;t undo that.
            </p>
          )}
          {canWrite ? (
            <SaveField
              key={`approval-${deal.hrdcApprovalDate}`}
              id="hrdc-approval"
              label="Approval date (optional)"
              type="date"
              value={deal.hrdcApprovalDate ?? ""}
              onSave={(v) => saveDeal({ hrdcApprovalDate: v || null })}
            />
          ) : (
            <p className="text-sm">
              Approval date:{" "}
              {deal.hrdcApprovalDate ? formatDate(deal.hrdcApprovalDate) : "—"}
            </p>
          )}
          {!approved &&
            !closed &&
            deal.hrdcApprovalDate &&
            !(deal.company && deal.headcount) && (
              <p className="text-warning text-xs">
                Add the company and headcount in step 1 to move this deal to
                Grant approved.
              </p>
            )}
        </Step>

        <Step {...step(5)}>
          <Tick
            label="JD14 received"
            state={deal.hrdc.jd14}
            checked={deal.hrdc.jd14 !== null}
            disabled={busy || !canWrite}
            onChange={tick("jd14", "JD14 received")}
          />
        </Step>
        <Step {...step(6)}>
          <Tick
            label="HRDC claim submitted"
            state={deal.hrdc.claimed}
            checked={deal.hrdc.claimed !== null}
            disabled={busy || !canConfirmMoney}
            onChange={tick("claimed", "HRDC claim submitted")}
          />
        </Step>
        <Step {...step(7)}>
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
        </Step>
      </ol>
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
      {dialog === "email" && (
        <HrdcEmailDialog
          dealId={deal.id}
          version={deal.version}
          onClose={() => setDialog(null)}
          onSent={() => {
            setDialog(null);
            onNotice("Grant email sent.");
            onChanged();
          }}
        />
      )}
      <ConfirmDialog
        open={dialog === "whatsapp"}
        onOpenChange={(open) => !open && setDialog(null)}
        title={`WhatsApp ${deal.person.name}?`}
        body={
          <p>
            It says the brochure and quotation for {deal.course?.name} are in
            their email, to submit by{" "}
            {deal.hrdcDeadlineDate ? formatDate(deal.hrdcDeadlineDate) : "—"},
            and asks for the Grant ID.
          </p>
        }
        confirmLabel="Send WhatsApp"
        tone="primary"
        onConfirm={async () => {
          const res = await fetch(`/api/deals/${deal.id}/hrdc-whatsapp`, {
            method: "POST",
          });
          if (!res.ok)
            return (
              (await res.json().catch(() => null))?.error?.message ??
              "Couldn't send the WhatsApp message."
            );
          setDialog(null);
          onNotice("WhatsApp reminder sent.");
        }}
      />
    </Panel>
  );
}

// One numbered step. The first unfinished one is marked, so staff see what to
// do next.
function Step({
  n,
  done,
  next,
  title,
  children,
}: {
  n: number;
  done: boolean;
  next: boolean;
  // Left out where the step is a single tick with its own label.
  title?: string;
  children: React.ReactNode;
}) {
  return (
    <li
      aria-current={next ? "step" : undefined}
      className="flex gap-3 py-3 first:pt-1 last:pb-1"
    >
      <span
        aria-hidden="true"
        className={cn(
          "grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold",
          next
            ? "bg-primary text-primary-foreground"
            : done
              ? "bg-success-soft text-success"
              : "bg-surface-sunken text-ink-muted",
        )}
      >
        {done ? "✓" : n}
      </span>
      <div className="min-w-0 flex-1 space-y-2">
        {title && (
          <h3 className="text-sm font-medium">
            {title}
            {next && (
              <span className="text-blue-ink ml-2 text-xs">Do this next</span>
            )}
          </h3>
        )}
        {children}
        {!title && next && (
          <p className="text-blue-ink text-xs">Do this next</p>
        )}
      </div>
    </li>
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
