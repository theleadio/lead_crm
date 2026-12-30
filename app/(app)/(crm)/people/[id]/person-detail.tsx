"use client";

import { noPriceLabel } from "@/lib/enrolments/payment-status-label";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import {
  BackLink,
  DetailError,
  DetailHeader,
  DetailSkeleton,
  Panel,
  Row,
} from "@/components/detail-kit";
import { CompanyPicker } from "./company-picker";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { flash } from "@/components/flash-toast";
import { Toast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDate, formatLastActivity, formatTime } from "@/lib/format/date";
import { dealValueLabel, formatMoneyMyr } from "@/lib/format/money";
import { enrolmentTotal } from "@/lib/people/enrolment-total";
import { displayName } from "@/lib/people/types";
import { NewDeal } from "../../deals/new-deal";
import { AddTask } from "../../tasks/task-dialog";
import { stageLabel } from "@/lib/deals/types";
import type {
  ConsentState,
  ListResponse,
  OwnerOption,
  PersonDetail,
  TimelineItem,
} from "@/lib/people/types";
import { versionHeaders } from "@/lib/api/version-headers";

type Person = PersonDetail["person"];
type Form = {
  fullName: string;
  preferredName: string;
  email: string;
  phone: string;
  whatsapp: string;
  preferredLanguage: "en" | "zh";
  jobTitle: string;
  icNumber: string;
  ownerId: string;
  notes: string;
};

const LANGUAGE = { en: "English", zh: "Chinese" } as const;
// The total under Enrolments, with its rule in words so it can't mislead:
// what is counted, what waits, what is left out.
function EnrolmentTotalNote({
  rows,
}: {
  rows: { status: string; pricePaidMyr: string | null }[];
}) {
  const t = enrolmentTotal(rows);
  if (rows.length === 0) return null;
  return (
    <div className="border-line mt-1 space-y-1 border-t pt-2 text-sm">
      <p className="flex justify-between font-semibold">
        <span>Total</span>
        <span>{formatMoneyMyr(t.total)}</span>
      </p>
      <p className="text-ink-muted text-xs">
        Adds the price of {t.counted} confirmed, attended or completed{" "}
        {t.counted === 1 ? "seat" : "seats"}. It is the seat price, not money
        received.
        {t.noPrice > 0 &&
          ` ${t.noPrice} ${t.noPrice === 1 ? "seat has" : "seats have"} no price yet and add nothing.`}
        {t.pending > 0 &&
          ` Not counted yet: ${t.pending} reserved or waiting for payment (${formatMoneyMyr(t.pendingTotal)}).`}
        {t.leftOut > 0 &&
          ` Left out: ${t.leftOut} cancelled, refunded, transferred or waitlisted.`}
      </p>
    </div>
  );
}

const label = (s: string) => s.replace(/_/g, " ");
const sentence = (s: string) => {
  const t = s.replace(/_/g, " ");
  return t.charAt(0).toUpperCase() + t.slice(1);
};

// Plain words for the Enquiries row (codes like "human_resolved" are not for staff).
const ENQUIRY_CHANNEL_WORDS: Record<string, string> = {
  whatsapp: "WhatsApp",
  ctwa: "WhatsApp ad",
  web_form: "Website form",
  lead_form: "Ad form",
  email: "Email",
  phone: "Phone call",
  walk_in: "Walk-in",
  payment_link: "Payment link",
};
const ENQUIRY_CATEGORY_WORDS: Record<string, string> = {
  api_key: "API key",
  certificate_request: "Certificate request",
  einvoice: "E-invoice",
  hrdc: "HRDC",
  login_access: "Login or access",
  post_class: "After the class",
};
const ENQUIRY_STATUS_WORDS: Record<string, string> = {
  open: "Open",
  waiting_customer: "Waiting for the customer",
  ai_resolved: "Solved by AI",
  human_resolved: "Solved by staff",
  converted: "Became a deal",
  closed: "Closed",
};

function toForm(p: Person): Form {
  return {
    fullName: p.fullName,
    preferredName: p.preferredName ?? "",
    email: p.email ?? "",
    phone: p.phone ?? "",
    whatsapp: p.whatsapp ?? "",
    preferredLanguage: p.preferredLanguage,
    jobTitle: p.jobTitle ?? "",
    icNumber: p.icNumber ?? "",
    ownerId: p.owner?.id ?? "",
    notes: p.notes ?? "",
  };
}

type LoadState =
  | { status: "loading" }
  | { status: "error"; code: number | null; message: string }
  | { status: "ready"; detail: PersonDetail };

export function PersonDetailView({
  id,
  canWrite,
  canExportData,
  canEditCompany,
  canMerge,
  canDelete,
  canReview,
  canCreateDeal,
  taskAccess,
  whatsapp,
}: {
  id: string;
  canWrite: boolean;
  canExportData: boolean;
  canEditCompany: boolean;
  // §9.3: super_admin and operations; other queue roles may only propose (§6).
  canMerge: boolean;
  canDelete: boolean;
  // §12.2: may clear a flag that was a false positive.
  canReview: boolean;
  // §9.2 quick action: the §6 deal row, not the person row.
  canCreateDeal: boolean;
  // §9.14: who may add a task here, or null for no Add task (§6 task row).
  taskAccess: { viewerId: string; assignedOnly: boolean } | null;
  // §9.2 quick action: their WhatsApp thread in the inbox (threadId), one the
  // viewer may start (threadId null), or null to hide the button.
  whatsapp: { threadId: string | null } | null;
}) {
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [reloadKey, setReloadKey] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  // One edit pattern across the CRM: a record opens read-only, and Edit
  // (top right) turns its details into the form until Save or Cancel.
  const [editing, setEditing] = useState(false);
  const dismissToast = useCallback(() => setToast(null), []);

  useEffect(() => {
    // Ignore flag, not AbortController: an abort mid-read errors the response
    // body stream, and that rejection reaches no catch of ours.
    let ignore = false;
    fetch(`/api/people/${encodeURIComponent(id)}`)
      .then(async (res) => {
        const body = await res.json();
        if (ignore) return;
        if (!res.ok)
          setState({
            status: "error",
            code: res.status,
            message: body.error?.message ?? "Couldn't load this person.",
          });
        else setState({ status: "ready", detail: body });
      })
      .catch(() => {
        if (ignore) return;
        setState({
          status: "error",
          code: null,
          message: "Couldn't load this person — check your connection.",
        });
      });
    return () => {
      ignore = true;
    };
  }, [id, reloadKey]);

  const reload = () => {
    setState({ status: "loading" });
    setReloadKey((k) => k + 1);
  };

  if (state.status === "loading") return <DetailSkeleton />;

  if (state.status === "error")
    return (
      <DetailError
        backHref="/people"
        backLabel="People"
        message={state.message}
        onRetry={state.code !== 404 && state.code !== 403 ? reload : undefined}
      />
    );

  const { detail } = state;
  const p = detail.person;
  const name = displayName(p.fullName, p.phone);
  const counts: Counts = {
    deals: detail.deals?.length ?? 0,
    enrolments: detail.enrolments?.length ?? 0,
    payments: detail.payments?.length ?? 0,
    enquiries: detail.enquiries?.length ?? 0,
  };

  return (
    <div className="space-y-6">
      {/* Up to this record's list (§9 cross-screen), narrowed to the queue
          the record is in: a person still flagged belongs to the §9.1 review
          queue, so the one link on the screen keeps Ops inside it instead of
          dropping them in the whole directory. Derived from the record, not
          from where the reader came from — the browser's Back button owns
          history. Once the flag is cleared the link is the plain list again. */}
      {p.needsReview ? (
        <BackLink
          href="/people?filter[needsReview]=true"
          label="People to review"
        />
      ) : (
        <BackLink href="/people" label="People" />
      )}

      <DetailHeader
        title={
          <>
            {name}
            {p.preferredName && (
              <span className="text-ink-muted font-normal">
                {" "}
                ({p.preferredName})
              </span>
            )}
          </>
        }
        meta={
          <>
            <Badge
              variant={p.stage === "student" ? "secondary" : "outline"}
              className="capitalize"
            >
              {p.stage}
            </Badge>
            <span>Owner: {p.owner?.fullName ?? "Unassigned"}</span>
            <span>{LANGUAGE[p.preferredLanguage]}</span>
            <span>Last activity: {formatLastActivity(p.lastActivityAt)}</span>
          </>
        }
        actions={
          <>
            {canWrite && !editing && (
              <Button variant="outline" onClick={() => setEditing(true)}>
                Edit
              </Button>
            )}
            {canCreateDeal && (
              <NewDeal
                pipeline="individual"
                person={{ id: p.id, fullName: name }}
              />
            )}
            {taskAccess && (
              <AddTask
                link={{ personId: p.id }}
                viewerId={taskAccess.viewerId}
                assignedOnly={taskAccess.assignedOnly}
              />
            )}
            {whatsapp?.threadId && (
              <Button variant="outline" asChild>
                <Link href={`/inbox?c=${whatsapp.threadId}`}>WhatsApp</Link>
              </Button>
            )}
            {whatsapp && !whatsapp.threadId && (
              <StartWhatsapp personId={p.id} onError={setToast} />
            )}
            {p.email && !p.email.includes("•") && (
              <Button variant="outline" asChild>
                <a href={`mailto:${p.email}`}>Email</a>
              </Button>
            )}
            {/* §14 PDPA portability, on the person's request (§7.1). */}
            {canExportData && (
              <>
                <Button variant="outline" asChild>
                  <a
                    href={`/api/people/${encodeURIComponent(p.id)}/data-export?format=json`}
                  >
                    Export data (JSON)
                  </a>
                </Button>
                <Button variant="outline" asChild>
                  <a
                    href={`/api/people/${encodeURIComponent(p.id)}/data-export?format=csv`}
                  >
                    Export data (CSV)
                  </a>
                </Button>
              </>
            )}
            {canDelete && (
              <DeletePerson id={p.id} name={name} counts={counts} />
            )}
            {canExportData && (
              <ErasePerson id={p.id} name={name} counts={counts} />
            )}
          </>
        }
      />

      {p.needsReview && (
        <ReviewBanner
          person={p}
          name={name}
          canMerge={canMerge}
          canReview={canReview}
          onCleared={reload}
        />
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="border-line bg-surface-raised rounded-md border p-5">
          <h2 className="mb-4 font-semibold">Details</h2>
          {canWrite && editing ? (
            <EditForm
              canMerge={canMerge}
              canEditCompany={canEditCompany}
              onNotice={setToast}
              key={p.version}
              person={p}
              onSaved={(person) => {
                setState({
                  status: "ready",
                  detail: { ...detail, person },
                });
                setEditing(false);
                setToast(
                  `Saved changes to ${person.fullName || "this person"}.`,
                );
              }}
              onCancel={() => setEditing(false)}
              onReload={reload}
            />
          ) : (
            <ReadOnlyDetails person={p} />
          )}
        </section>

        <div className="space-y-4">
          <Panel title="Attribution">
            <TouchLine label="First touch" t={detail.attribution.firstTouch} />
            <TouchLine
              label="Latest touch"
              t={detail.attribution.latestTouch}
            />
          </Panel>

          {detail.deals && (
            <Panel title="Deals" empty={!detail.deals.length}>
              {detail.deals.map((d) => (
                <Row key={d.id}>
                  <span>{d.courseName}</span>
                  <span className="capitalize">
                    {stageLabel(d.pipeline, d.stage)}
                  </span>
                  <span>{dealValueLabel(d.amountMyr)}</span>
                  <span>{d.owner ?? "Unassigned"}</span>
                </Row>
              ))}
            </Panel>
          )}

          {detail.enrolments && (
            <Panel title="Enrolments" empty={!detail.enrolments.length}>
              {detail.enrolments.map((e) => (
                <Row key={e.id}>
                  {/* §9.11: the enrolment's own screen, where its status,
                      payments and transfer live. */}
                  <span>
                    <Link
                      href={`/enrolments/${e.id}`}
                      title={e.classCode}
                      className="text-blue-ink hover:underline"
                    >
                      {e.className}
                    </Link>
                    <span className="text-ink-muted block text-xs">
                      {e.classDates}
                    </span>
                  </span>
                  <span className="capitalize">{label(e.status)}</span>
                  <span>
                    {e.groupPayer
                      ? `Included in group payment (${e.groupPayer})`
                      : e.pricePaidMyr
                        ? formatMoneyMyr(e.pricePaidMyr)
                        : noPriceLabel(
                            e.fundingType,
                            e.sheetPayment,
                            e.startDate,
                            { freeClass: e.freeClass, otherCopy: e.otherCopy },
                          )}
                  </span>
                </Row>
              ))}
              <EnrolmentTotalNote rows={detail.enrolments} />
            </Panel>
          )}

          {detail.payments && (
            <Panel title="Payments" empty={!detail.payments.length}>
              {detail.payments.map((pay) => (
                <Row key={pay.id}>
                  <span className="capitalize">{label(pay.method)}</span>
                  <span>{formatMoneyMyr(pay.amountMyr)}</span>
                  <span>{pay.paidAt ? formatDate(pay.paidAt) : "—"}</span>
                  <span className="capitalize">{label(pay.status)}</span>
                </Row>
              ))}
            </Panel>
          )}

          {detail.enquiries && (
            <Panel title="Enquiries" empty={!detail.enquiries.length}>
              {detail.enquiries.map((q) => (
                <Row key={q.id}>
                  <span>
                    {ENQUIRY_CHANNEL_WORDS[q.channel] ?? sentence(q.channel)}
                  </span>
                  <span>
                    {ENQUIRY_CATEGORY_WORDS[q.category] ?? sentence(q.category)}
                  </span>
                  <span>
                    {ENQUIRY_STATUS_WORDS[q.status] ?? sentence(q.status)}
                  </span>
                  <span>
                    {q.handledBy === "ai"
                      ? "Answered by AI"
                      : "Handled by staff"}
                  </span>
                </Row>
              ))}
            </Panel>
          )}

          <ConsentPanel personId={p.id} />
          <TimelinePanel personId={p.id} />
        </div>
      </div>

      <Toast message={toast} onDismiss={dismissToast} />
    </div>
  );
}

function EditForm({
  canMerge,
  canEditCompany,
  onNotice,
  person,
  onSaved,
  onCancel,
  onReload,
}: {
  canMerge: boolean;
  canEditCompany: boolean;
  onNotice: (message: string) => void;
  person: Person;
  onSaved: (person: Person) => void;
  onCancel: () => void;
  onReload: () => void;
}) {
  const initial = toForm(person);
  const [form, setForm] = useState<Form>(initial);
  const [owners, setOwners] = useState<OwnerOption[]>([]);
  const [saving, setSaving] = useState(false);
  // §13: never lose typed input silently — Cancel with changes asks first.
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [error, setError] = useState<{
    message: string;
    existing?: { id: string; fullName: string };
    stale?: boolean;
  } | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    fetch("/api/users/options")
      .then((r) => (r.ok ? r.json() : { data: [] }))
      .then((b) => setOwners(b.data))
      .catch(() => setOwners([]));
  }, []);

  const changed = (Object.keys(form) as (keyof Form)[]).filter(
    (k) => form[k] !== initial[k],
  );
  const set = (key: keyof Form) => (value: string) =>
    setForm((f) => ({ ...f, [key]: value }));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!changed.length) return;
    setSaving(true);
    setError(null);
    setFieldErrors({});

    // Only changed fields — PATCH is partial (spec §7).
    const patch: Record<string, string | null> = {};
    for (const k of changed)
      patch[k] = k === "ownerId" ? form.ownerId || null : form[k];

    try {
      const res = await fetch(`/api/people/${encodeURIComponent(person.id)}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...versionHeaders(person.version),
        },
        body: JSON.stringify(patch),
      });
      const body = await res.json();
      if (!res.ok) {
        // Spec §9 cross-screen: never lose typed input on a failed save.
        setError({
          message: body.error?.message ?? "Couldn't save.",
          existing: body.error?.existing,
          stale: body.error?.code === "stale_edit",
        });
        setFieldErrors(body.error?.fields ?? {});
        return;
      }
      onSaved(body);
    } catch {
      setError({
        message:
          "Couldn't save — check your connection. Your changes are still here.",
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="space-y-3" noValidate>
      {error && (
        <div
          role="alert"
          className="bg-danger-soft text-danger rounded-md p-3 text-sm"
        >
          <p>{error.message}</p>
          {error.existing && (
            <div className="mt-1 flex gap-4">
              <Link href={`/people/${error.existing.id}`} className="underline">
                Open {error.existing.fullName || "their record"}
              </Link>
              {canMerge && (
                <Link
                  href={`/people/${person.id}/merge?with=${error.existing.id}`}
                  className="underline"
                >
                  Merge
                </Link>
              )}
            </div>
          )}
          {error.stale && (
            <Button
              type="button"
              variant="outline"
              className="mt-2"
              onClick={onReload}
            >
              Reload
            </Button>
          )}
        </div>
      )}

      <Field
        id="fullName"
        label="Full name"
        required
        error={fieldErrors.fullName}
      >
        <Input
          id="fullName"
          value={form.fullName}
          onChange={(e) => set("fullName")(e.target.value)}
        />
      </Field>
      <Field
        id="preferredName"
        label="Preferred name"
        error={fieldErrors.preferredName}
      >
        <Input
          id="preferredName"
          value={form.preferredName}
          onChange={(e) => set("preferredName")(e.target.value)}
        />
      </Field>
      <Field id="icNumber" label="IC number" error={fieldErrors.icNumber}>
        <Input
          id="icNumber"
          autoComplete="off"
          placeholder="900101-14-5678 or passport number"
          value={form.icNumber}
          onChange={(e) => set("icNumber")(e.target.value)}
        />
      </Field>
      <Field id="email" label="Email" error={fieldErrors.email}>
        <Input
          id="email"
          type="email"
          value={form.email}
          onChange={(e) => set("email")(e.target.value)}
        />
      </Field>
      <Field id="phone" label="Phone" error={fieldErrors.phone}>
        <Input
          id="phone"
          type="tel"
          placeholder="+60 12-345 6789"
          value={form.phone}
          onChange={(e) => set("phone")(e.target.value)}
        />
      </Field>
      <Field id="whatsapp" label="WhatsApp" error={fieldErrors.whatsapp}>
        <Input
          id="whatsapp"
          type="tel"
          placeholder="+60 12-345 6789"
          value={form.whatsapp}
          onChange={(e) => set("whatsapp")(e.target.value)}
        />
      </Field>
      <Field
        id="preferredLanguage"
        label="Language"
        error={fieldErrors.preferredLanguage}
      >
        <select
          id="preferredLanguage"
          value={form.preferredLanguage}
          onChange={(e) => set("preferredLanguage")(e.target.value)}
          className="border-line-strong bg-surface-sunken text-ink focus-visible:outline-focus-ring h-9 w-full rounded-sm border px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          <option value="en">English</option>
          <option value="zh">Chinese</option>
        </select>
      </Field>
      <Field id="jobTitle" label="Job title" error={fieldErrors.jobTitle}>
        <Input
          id="jobTitle"
          value={form.jobTitle}
          onChange={(e) => set("jobTitle")(e.target.value)}
        />
      </Field>
      <Field id="company" label="Company">
        <CompanyPicker
          personId={person.id}
          jobTitle={form.jobTitle}
          current={
            person.companyId && person.companyName
              ? { id: person.companyId, name: person.companyName }
              : null
          }
          givenName={person.companyNameGiven}
          canWrite={canEditCompany}
          onChanged={onNotice}
        />
      </Field>
      <Field id="ownerId" label="Owner" error={fieldErrors.ownerId}>
        <select
          id="ownerId"
          value={form.ownerId}
          onChange={(e) => set("ownerId")(e.target.value)}
          className="border-line-strong bg-surface-sunken text-ink focus-visible:outline-focus-ring h-9 w-full rounded-sm border px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          <option value="">Unassigned</option>
          {owners.map((o) => (
            <option key={o.id} value={o.id}>
              {o.fullName}
            </option>
          ))}
        </select>
      </Field>
      <Field id="notes" label="Notes" error={fieldErrors.notes}>
        <textarea
          id="notes"
          rows={4}
          value={form.notes}
          onChange={(e) => set("notes")(e.target.value)}
          className="border-line-strong bg-surface-sunken text-ink focus-visible:outline-focus-ring w-full rounded-sm border px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-2"
        />
      </Field>

      <div className="flex gap-2 pt-2">
        <Button type="submit" disabled={saving || !changed.length}>
          {saving ? "Saving…" : "Save changes"}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={saving}
          onClick={() => (changed.length ? setConfirmCancel(true) : onCancel())}
        >
          Cancel
        </Button>
      </div>
      <ConfirmDialog
        open={confirmCancel}
        onOpenChange={setConfirmCancel}
        title="Discard your changes?"
        body={<p>What you changed in this form is not saved.</p>}
        confirmLabel="Discard changes"
        cancelLabel="Keep editing"
        onConfirm={async () => onCancel()}
      />
    </form>
  );
}

function ReadOnlyDetails({ person: p }: { person: Person }) {
  const rows: [string, string | null][] = [
    ["Full name", p.fullName || null],
    ["Preferred name", p.preferredName],
    ["IC number", p.icNumber],
    ["Email", p.email],
    ["Phone", p.phone],
    ["WhatsApp", p.whatsapp],
    ["Language", LANGUAGE[p.preferredLanguage]],
    ["Job title", p.jobTitle],
    ["Company", p.companyName],
    ["Owner", p.owner?.fullName ?? null],
    ["Notes", p.notes],
  ];
  return (
    <dl className="grid grid-cols-[8rem_1fr] gap-x-4 gap-y-2 text-sm">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-ink-muted">{k}</dt>
          <dd className="whitespace-pre-wrap">{v ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}

function Field({
  id,
  label,
  required,
  error,
  children,
}: {
  id: string;
  label: string;
  required?: boolean;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="text-ink text-sm font-medium">
        {label}
        {required && <span className="text-danger"> *</span>}
      </label>
      {children}
      {error && <p className="text-danger text-xs">{error}</p>}
    </div>
  );
}

function TouchLine({
  label: title,
  t,
}: {
  label: string;
  t: PersonDetail["attribution"]["firstTouch"];
}) {
  return (
    <p className="grid grid-cols-[6.5rem_1fr] gap-2 py-1 text-sm">
      <span className="text-ink-muted">{title}</span>
      <span>
        {t
          ? t.registeredFor
            ? `Registered for ${t.registeredFor} · ${formatDate(t.occurredAt)}`
            : `${t.utmSource ?? label(t.channel)}${t.utmCampaign ? ` · ${t.utmCampaign}` : ""} · ${formatDate(t.occurredAt)}`
          : "—"}
      </span>
    </p>
  );
}

function ConsentPanel({ personId }: { personId: string }) {
  const [consent, setConsent] = useState<ConsentState[] | null | "error">(null);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    fetch(`/api/consent/${encodeURIComponent(personId)}`)
      .then(async (res) => {
        if (res.status === 403) return setHidden(true);
        if (!res.ok) return setConsent("error");
        setConsent((await res.json()).data);
      })
      .catch(() => setConsent("error"));
  }, [personId]);

  if (hidden) return null;
  return (
    <Panel title="Consent" empty={Array.isArray(consent) && !consent.length}>
      {consent === null ? (
        <div className="bg-surface-sunken h-10 animate-pulse rounded-sm" />
      ) : consent === "error" ? (
        <p className="text-danger text-sm">Couldn&apos;t load consent.</p>
      ) : (
        consent.map((c) => (
          <Row key={c.purpose}>
            <span>
              {c.purpose === "marketing_email"
                ? "Marketing email"
                : "Marketing WhatsApp"}
            </span>
            <span className={c.isGranted ? "text-success" : "text-danger"}>
              {c.isGranted ? "Granted" : "Withdrawn"}
            </span>
            <span>{formatDate(c.recordedAt)}</span>
          </Row>
        ))
      )}
    </Panel>
  );
}

// GET /api/people/:id/timeline (spec §7.1): 50 per page, "Load more" appends.
function TimelinePanel({ personId }: { personId: string }) {
  const [items, setItems] = useState<TimelineItem[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    fetch(`/api/people/${encodeURIComponent(personId)}/timeline?page=${page}`)
      .then(async (res) => {
        if (!res.ok) throw new Error();
        const body: ListResponse<TimelineItem> = await res.json();
        setItems((prev) => (page === 1 ? body.data : [...prev, ...body.data]));
        setTotal(body.page.total);
        setError(false);
      })
      .catch(() => setError(true))
      .finally(() => setLoading(false));
  }, [personId, page]);

  const loadPage = (next: number) => {
    setLoading(true);
    setPage(next);
  };

  return (
    <Panel title="Timeline" empty={!loading && !error && total === 0}>
      {error ? (
        <div className="text-danger text-sm">
          Couldn&apos;t load the timeline.{" "}
          <Button variant="link" onClick={() => loadPage(page)}>
            Retry
          </Button>
        </div>
      ) : (
        <>
          <ol className="space-y-2">
            {items.map((t, i) => (
              <li key={i} className="flex gap-3 text-sm">
                <span className="text-ink-muted w-36 shrink-0">
                  {formatDate(t.at)}, {formatTime(t.at)}
                </span>
                <span>{t.text}</span>
              </li>
            ))}
          </ol>
          {loading && (
            <div className="bg-surface-sunken mt-2 h-10 animate-pulse rounded-sm" />
          )}
          {!loading && total !== null && items.length < total && (
            <Button
              variant="outline"
              size="sm"
              className="mt-3"
              onClick={() => loadPage(page + 1)}
            >
              Load more
            </Button>
          )}
        </>
      )}
    </Panel>
  );
}

// §12.2 / §9.2: why the record is flagged, who it may duplicate, and the two
// ways out — merge them (§9.3) or say they are different people. A flag with
// no pair recorded shows the reason alone: §9.3 has nothing to open.
function ReviewBanner({
  person,
  name,
  canMerge,
  canReview,
  onCleared,
}: {
  person: PersonDetail["person"];
  name: string;
  canMerge: boolean;
  canReview: boolean;
  onCleared: () => void;
}) {
  const other = person.duplicateOf;
  // §12.2 (O50): `phone_unnormalised` and `no_name` name a defect in this
  // record, so there is no pair to judge — the route refuses them too. The
  // way out is the edit that fixes the record.
  const canDismiss = canReview && person.needsReviewIsPair;
  return (
    <div className="border-warning bg-warning-soft text-warning space-y-2 rounded-md border px-4 py-3 text-sm">
      <p>Needs review: {person.needsReviewReason}</p>
      {other && (
        <p>
          Possible duplicate of{" "}
          <Link href={`/people/${other.id}`} className="underline">
            {other.fullName || "an unnamed record"}
          </Link>
          .
        </p>
      )}
      {(canDismiss || (canMerge && other)) && (
        <div className="flex flex-wrap gap-2 pt-1">
          {canMerge && other && (
            <Button variant="outline" size="sm" asChild>
              <Link href={`/people/${person.id}/merge?with=${other.id}`}>
                Compare and merge
              </Link>
            </Button>
          )}
          {canDismiss && (
            <NotADuplicate
              id={person.id}
              name={name}
              version={person.version}
              other={other}
              onCleared={onCleared}
            />
          )}
        </div>
      )}
    </div>
  );
}

// Clearing a flag is not undoable from the screen, so it confirms first
// (§9 cross-screen, §13). The note goes to the audit row, never to the
// person. A failure leaves the banner up with the message beside it.
function NotADuplicate({
  id,
  name,
  version,
  other,
  onCleared,
}: {
  id: string;
  name: string;
  version: number;
  other: { id: string; fullName: string } | null;
  onCleared: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");

  async function dismiss() {
    const res = await fetch(
      `/api/people/${encodeURIComponent(id)}/review/dismiss`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...versionHeaders(version),
        },
        body: JSON.stringify({ note: note.trim() || undefined }),
      },
    );
    if (!res.ok)
      return (
        (await res.json().catch(() => null))?.error?.message ??
        "Couldn't clear the review flag."
      );
    flash(`${name} is no longer flagged for review.`);
    onCleared();
  }

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        Not a duplicate
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Not a duplicate"
        body={
          <>
            {name} stops being flagged for review
            {other ? ` and the task about ${other.fullName} is closed` : ""}.
            Nothing about either record changes.
          </>
        }
        confirmLabel="Clear the flag"
        tone="primary"
        onConfirm={dismiss}
      >
        <Input
          aria-label="Why they are not a duplicate"
          placeholder="Why (optional)"
          value={note}
          maxLength={2000}
          onChange={(e) => setNote(e.target.value)}
        />
      </ConfirmDialog>
    </>
  );
}

type Counts = {
  deals: number;
  enrolments: number;
  payments: number;
  enquiries: number;
};

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;
const countsText = (c: Counts) =>
  `${plural(c.deals, "deal")}, ${plural(c.enrolments, "enrolment")}, ${plural(c.payments, "payment")} and ${plural(c.enquiries, "enquiry", "enquiries")}`;

// Soft delete, super_admin and operations (button is UX; DELETE re-checks). Reason is
// required and goes to the audit log.
function DeletePerson({
  id,
  name,
  counts,
}: {
  id: string;
  name: string;
  counts: Counts;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");

  async function remove() {
    const res = await fetch(`/api/people/${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason }),
    });
    if (!res.ok) return (await res.json()).error?.message ?? "Couldn't delete.";
    flash(`Deleted ${name}.`);
    router.push("/people");
  }

  return (
    <>
      <Button variant="destructive" onClick={() => setOpen(true)}>
        Delete
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={`Delete ${name}?`}
        body={
          <>
            <p>
              They disappear from all lists. Use this for test data or mistakes
              only.
            </p>
            <p>Linked records: {countsText(counts)}.</p>
          </>
        }
        confirmLabel="Delete"
        cancelLabel="Keep person"
        canConfirm={Boolean(reason.trim())}
        onConfirm={remove}
      >
        <Input
          aria-label="Reason for deleting"
          placeholder="Reason (required)"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </ConfirmDialog>
    </>
  );
}

// PDPA erasure = anonymise (spec 12.10), on the person's request.
// Irreversible, so the admin types the name first; the reason is audited.
function ErasePerson({
  id,
  name,
  counts,
}: {
  id: string;
  name: string;
  counts: Counts;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState("");

  async function erase() {
    const res = await fetch(`/api/people/${encodeURIComponent(id)}/erase`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason }),
    });
    if (!res.ok) return (await res.json()).error?.message ?? "Couldn't erase.";
    flash(`Erased personal data for ${name}.`);
    router.push("/people");
  }

  return (
    <>
      <Button variant="destructive" onClick={() => setOpen(true)}>
        Erase personal data
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={`Erase personal data for ${name}?`}
        body={
          <>
            <p>
              PDPA request. Name, email, phone, notes and messages are cleared.{" "}
              <strong>This can&apos;t be undone.</strong>
            </p>
            <p>Kept: {countsText(counts)}.</p>
          </>
        }
        confirmLabel="Erase"
        cancelLabel="Keep data"
        canConfirm={Boolean(reason.trim()) && typed.trim() === name}
        onConfirm={erase}
      >
        <Input
          aria-label="Reason for erasing"
          placeholder="Reason (required)"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        <Input
          aria-label="Type the name to confirm"
          placeholder={`Type "${name}" to confirm`}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
        />
      </ConfirmDialog>
    </>
  );
}

// Someone who never wrote to us: start their WhatsApp thread, then open it in
// the inbox, where the first message is an approved template.
function StartWhatsapp({
  personId,
  onError,
}: {
  personId: string;
  onError: (message: string) => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="outline"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        const res = await fetch(`/api/people/${personId}/whatsapp`, {
          method: "POST",
        }).catch(() => null);
        const body = (await res?.json().catch(() => null)) as {
          conversationId?: string;
          error?: { message?: string };
        } | null;
        if (res?.ok && body?.conversationId)
          return router.push(`/inbox?c=${body.conversationId}`);
        setBusy(false);
        onError(
          body?.error?.message ??
            "Couldn't open WhatsApp for this person. Try again.",
        );
      }}
    >
      {busy ? "Opening…" : "WhatsApp"}
    </Button>
  );
}
