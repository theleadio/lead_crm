"use client";

import { noPriceLabel } from "@/lib/enrolments/payment-status-label";
import { DateField } from "@/components/date-field";
import Link from "next/link";
import { Fragment, useCallback, useEffect, useState } from "react";
import { LostReasonDialog } from "../lost-reason-dialog";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { CompanySelect } from "./company-select";
import { AddTask } from "../../tasks/task-dialog";
import { CreateEnrolment } from "./create-enrolment";
import { HrdcPanel } from "./hrdc-panel";
import { patchRecord, SaveField } from "./save-field";
import {
  BackLink,
  DetailError,
  DetailHeader,
  DetailSkeleton,
  Panel,
  Row,
} from "@/components/detail-kit";
import { Toast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDate } from "@/lib/format/date";
import { classFullName } from "@/lib/classes/types";
import { dealValueLabel, formatMoneyMyr } from "@/lib/format/money";
import {
  agingTone,
  daysInStage,
  hrdcSeatLabel,
  suggestDealValue,
} from "@/lib/deals/format";
import {
  FUNDING_TYPES,
  STAGES,
  pipelineLabel,
  stageLabel,
  type DealAd,
  type DealDetail,
  type FundingType,
  type Ref,
  type Stage,
} from "@/lib/deals/types";
import type { TransferTarget } from "@/lib/enrolments/types";
import type { OwnerOption } from "@/lib/people/types";
import { versionHeaders } from "@/lib/api/version-headers";

// Spec §9.6 Deal detail. Stage is moved through POST /api/deals/:id/stage —
// the same route the board uses — and never through PATCH (§12.5).

type Form = {
  companyId: string;
  courseId: string;
  classId: string;
  ownerId: string;
  headcount: string;
  amountMyr: string;
  fundingType: string;
  hrdcGrantRef: string;
  hrdcApprovalDate: string;
  hrdcDeadlineDate: string;
  lostReasonId: string;
};

function toForm(d: DealDetail): Form {
  return {
    companyId: d.company?.id ?? "",
    courseId: d.course?.id ?? "",
    classId: d.class?.id ?? "",
    ownerId: d.owner?.id ?? "",
    headcount: d.headcount == null ? "" : String(d.headcount),
    amountMyr: d.amountMyr ?? "",
    fundingType: d.fundingType ?? "",
    hrdcGrantRef: d.hrdcGrantRef ?? "",
    hrdcApprovalDate: d.hrdcApprovalDate ?? "",
    hrdcDeadlineDate: d.hrdcDeadlineDate ?? "",
    lostReasonId: d.lostReason?.id ?? "",
  };
}

const FUNDING_LABELS: Record<FundingType, string> = {
  self: "Self funded",
  company: "Company",
  hrdc: "HRDC",
  other: "Other",
};

const label = (s: string) => s.replace(/_/g, " ");

type LoadState =
  | { status: "loading" }
  | { status: "error"; code: number | null; message: string }
  | { status: "ready"; deal: DealDetail };

export function DealDetailView({
  id,
  access,
  whatsappReady,
  bukkuReady,
  taskAccess,
}: {
  id: string;
  // Finance writes HRDC deals only, so which one applies waits for the deal.
  access: {
    individual: boolean;
    corporate: boolean;
    confirmMoney: boolean;
    brochure: boolean;
    enrol: boolean;
    classWrite: boolean;
  };
  whatsappReady: boolean;
  bukkuReady: boolean;
  // §9.14: who may add a task here, or null for no Add task (§6 task row).
  taskAccess: { viewerId: string; assignedOnly: boolean } | null;
}) {
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [reloadKey, setReloadKey] = useState(0);
  const [toast, setToast] = useState<React.ReactNode | null>(null);
  // One edit pattern across the CRM: a record opens read-only, and Edit
  // (top right) turns its details into the form until Save or Cancel.
  const [editing, setEditing] = useState(false);
  const dismissToast = useCallback(() => setToast(null), []);

  useEffect(() => {
    // Ignore flag, not AbortController: an abort mid-read errors the response
    // body stream, and that rejection reaches no catch of ours.
    let ignore = false;
    fetch(`/api/deals/${encodeURIComponent(id)}`)
      .then(async (res) => {
        const body = await res.json();
        if (ignore) return;
        if (!res.ok)
          setState({
            status: "error",
            code: res.status,
            message: body.error?.message ?? "Couldn't load this deal.",
          });
        else setState({ status: "ready", deal: body });
      })
      .catch(() => {
        if (ignore) return;
        setState({
          status: "error",
          code: null,
          message: "Couldn't load this deal — check your connection.",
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

  // Re-read without blanking the screen. A stage move changes the stage, the
  // days-in-stage reset and the history row, but the rest of the deal is
  // still on screen and correct — a skeleton flash would throw it away.
  const refresh = () => setReloadKey((k) => k + 1);

  if (state.status === "loading") return <DetailSkeleton />;

  if (state.status === "error")
    return (
      <DetailError
        backHref="/deals"
        backLabel="Deals"
        message={state.message}
        onRetry={state.code !== 404 && state.code !== 403 ? reload : undefined}
      />
    );

  const d = state.deal;
  const canWrite = access[d.pipeline];
  const isHrdcDeal = d.pipeline === "corporate";
  const days = daysInStage(d.stageChangedAt);
  const tone = agingTone(d.stage, days);

  return (
    <div className="space-y-6">
      <BackLink
        href={isHrdcDeal ? "/deals?pipeline=corporate" : "/deals"}
        label={isHrdcDeal ? "HRDC deals" : "Deals"}
      />

      <DetailHeader
        title={
          <>
            <Link
              href={`/people/${d.person.id}`}
              className="text-blue-ink hover:underline"
            >
              {d.person.name || "Unnamed"}
            </Link>
            {d.course && (
              <span className="text-ink-muted font-normal">
                {" "}
                — {d.course.name}
              </span>
            )}
          </>
        }
        meta={
          <>
            <Badge variant="outline">{pipelineLabel(d.pipeline)}</Badge>
            <Badge
              variant={
                d.stage === "won"
                  ? "success"
                  : d.stage === "lost"
                    ? "destructive"
                    : "secondary"
              }
            >
              {stageLabel(d.pipeline, d.stage)}
            </Badge>
            <span>{dealValueLabel(d.amountMyr)}</span>
            <span>Owner: {d.owner?.name ?? "Unassigned"}</span>
            <span
              className={
                tone === "red"
                  ? "text-danger"
                  : tone === "amber"
                    ? "text-warning"
                    : undefined
              }
            >
              {days} {days === 1 ? "day" : "days"} in stage
            </span>
          </>
        }
        actions={
          <>
            {canWrite && !editing && (
              <Button variant="outline" onClick={() => setEditing(true)}>
                Edit
              </Button>
            )}
            <DealActions
              deal={d}
              canWrite={canWrite}
              canEnrol={access.enrol}
              canAddClass={access.classWrite}
              onNotice={setToast}
              onReload={reload}
            />
            {/* Task write, not deal write: marketing reads deals and may
                still add a task about one (§6). */}
            {taskAccess && (
              <AddTask
                link={{ dealId: d.id }}
                viewerId={taskAccess.viewerId}
                assignedOnly={taskAccess.assignedOnly}
                onAdded={(message) => {
                  setToast(message);
                  reload();
                }}
              />
            )}
          </>
        }
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="border-line bg-surface-raised rounded-md border p-4">
          <h2 className="mb-4 font-semibold">Details</h2>
          {canWrite && editing ? (
            <EditForm
              key={d.id}
              deal={d}
              onSaved={(deal) => {
                setState({ status: "ready", deal });
                setEditing(false);
                setToast("Saved changes to this deal.");
              }}
              onCancel={() => setEditing(false)}
              onReload={reload}
            />
          ) : (
            <ReadOnlyDetails deal={d} />
          )}
        </section>

        <div className="space-y-4">
          <StageControl
            // Remount on every save, so a refused move's message doesn't
            // outlive the edit that fixed it.
            key={d.version}
            deal={d}
            canWrite={canWrite}
            canConfirmMoney={access.confirmMoney}
            onMoved={refresh}
            onNotice={setToast}
          />

          {isHrdcDeal && (
            <HrdcPanel
              deal={d}
              canWrite={canWrite}
              canWriteBrochure={access.brochure}
              canConfirmMoney={access.confirmMoney}
              whatsappReady={whatsappReady}
              bukkuReady={bukkuReady}
              onChanged={refresh}
              onNotice={setToast}
            />
          )}

          <Panel
            title={isHrdcDeal ? "Participants" : "Enrolments"}
            empty={!d.enrolments.length}
          >
            {d.enrolments.map((e) =>
              isHrdcDeal ? (
                <Row key={e.id}>
                  <Link
                    href={`/people/${e.personId}`}
                    className="text-blue-ink hover:underline"
                  >
                    {e.personName || "Unnamed"}
                  </Link>
                  <span>{e.className ?? "—"}</span>
                  {canWrite ? (
                    <SaveField
                      key={`ic-${e.icNumber}`}
                      id={`ic-${e.id}`}
                      label={`IC number of ${e.personName || "this participant"}`}
                      hideLabel
                      placeholder="IC missing"
                      value={e.icNumber ?? ""}
                      onSave={async (icNumber) => {
                        const r = await patchRecord(
                          `/api/people/${e.personId}`,
                          versionHeaders(e.personVersion),
                          { icNumber },
                        );
                        if ("error" in r) return r.error;
                        setToast("IC number saved.");
                        refresh();
                      }}
                    />
                  ) : (
                    <span className={e.icNumber ? undefined : "text-warning"}>
                      {e.icNumber ?? "IC missing"}
                    </span>
                  )}
                  <span>{hrdcSeatLabel(e.status, d.stage)}</span>
                </Row>
              ) : (
                <Row key={e.id}>
                  {/* The seat itself: where staff record the payment. */}
                  <Link
                    href={`/enrolments/${e.id}`}
                    className="text-blue-ink hover:underline"
                  >
                    {e.className ?? "—"}
                  </Link>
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
              ),
            )}
          </Panel>
          {/* §9.6: a won deal with no enrolment should get one. */}
          {d.stage === "won" && !d.enrolments.length && (
            <p className="text-ink-muted text-sm">
              {isHrdcDeal
                ? "The money is in but nobody is enrolled yet. Use Add participant above so each person has a seat."
                : "This deal is won with no enrolment yet. Use Create enrolment above so the student has a seat."}
            </p>
          )}

          <Panel title="Stage history" empty={!d.stageHistory.length}>
            {d.stageHistory.length > 1 && (
              <p className="text-ink-muted mb-1 text-xs">Newest first</p>
            )}
            {d.stageHistory.map((h, i) => (
              <Row key={h.id}>
                <span className="capitalize">
                  {h.fromStage
                    ? stageLabel(d.pipeline, h.fromStage)
                    : "Created"}{" "}
                  → {stageLabel(d.pipeline, h.toStage)}
                  {/* The deal keeps one reason, the latest, so it is shown on
                      the newest Lost move only while the deal is still lost. */}
                  {h.toStage === "lost" &&
                    d.stage === "lost" &&
                    d.lostReason &&
                    d.stageHistory.findIndex((x) => x.toStage === "lost") ===
                      i && (
                      <span className="text-ink-muted normal-case">
                        {" "}
                        ({d.lostReason.labelEn})
                      </span>
                    )}
                </span>
                <span>{formatDate(h.changedAt)}</span>
                <span>{h.changedBy ?? "—"}</span>
              </Row>
            ))}
          </Panel>

          <Panel title="Tasks" empty={!d.tasks.length}>
            {d.tasks.map((t) => (
              <Row key={t.id}>
                <span className={t.doneAt ? "text-ink-muted line-through" : ""}>
                  {t.title}
                </span>
                <span className="capitalize">{label(t.type)}</span>
                <span>{t.dueAt ? formatDate(t.dueAt) : "No due date"}</span>
                <span>{t.assignedTo ?? "Unassigned"}</span>
              </Row>
            ))}
          </Panel>

          {d.ad && <AdPanel ad={d.ad} />}

          <Panel title="Linked enquiry" empty={!d.enquiry}>
            {d.enquiry && (
              <Row>
                <span className="capitalize">{label(d.enquiry.channel)}</span>
                <span className="capitalize">
                  {d.enquiry.category ? label(d.enquiry.category) : "—"}
                </span>
                <span className="capitalize">{label(d.enquiry.status)}</span>
                <span>
                  {d.enquiry.firstMessageAt
                    ? formatDate(d.enquiry.firstMessageAt)
                    : "—"}
                </span>
              </Row>
            )}
          </Panel>
        </div>
      </div>

      <Toast message={toast} onDismiss={dismissToast} />
    </div>
  );
}

// Where this lead came from. A line Meta told us nothing about is left out.
function AdPanel({ ad }: { ad: DealAd }) {
  const lines = [
    ["Came from", ad.source],
    ["Campaign", ad.campaign],
    ["Ad set", ad.adSet],
    ["Ad", ad.ad],
    ["Ad ID", ad.adId],
    ["Form", ad.form],
  ].filter((l): l is [string, string] => !!l[1]);
  return (
    <section className="border-line bg-surface-raised rounded-md border p-4 text-sm">
      <h2 className="mb-3 font-semibold">Ad details</h2>
      <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1.5">
        {lines.map(([name, value]) => (
          <Fragment key={name}>
            <dt className="text-ink-muted">{name}</dt>
            <dd className="break-words">{value}</dd>
          </Fragment>
        ))}
      </dl>
      {ad.link && (
        <a
          href={ad.link}
          target="_blank"
          rel="noopener noreferrer"
          className="text-ink mt-3 inline-block font-semibold underline"
        >
          See the ad
        </a>
      )}
    </section>
  );
}

// Send checkout link still waits on Shawn's checkout route. Disabled and
// labelled, so the screen says "coming" rather than "not in the product".
// Create enrolment is live: §9.11 landed, and this is the only screen that
// knows the deal (§9.6). Add task (§9.14) sits beside these, gated on task
// write rather than deal write.
function DealActions({
  deal,
  canWrite,
  canEnrol,
  canAddClass,
  onNotice,
  onReload,
}: {
  deal: DealDetail;
  canWrite: boolean;
  // Sales write the deal but not its seats, so on the HRDC board they don't
  // see a button that would only refuse them.
  canEnrol: boolean;
  canAddClass: boolean;
  onNotice: (message: React.ReactNode) => void;
  onReload: () => void;
}) {
  if (!canWrite) return null;
  return (
    <>
      {/* HRD Corp pays an HRDC deal, so there is no checkout to send. */}
      {deal.pipeline === "individual" && (
        <Button variant="outline" disabled title="Not available yet">
          Send checkout link
        </Button>
      )}
      {(deal.pipeline === "individual" || canEnrol) && (
        <CreateEnrolment
          dealId={deal.id}
          person={{ id: deal.person.id, fullName: deal.person.name }}
          pickPerson={deal.pipeline === "corporate"}
          courseId={deal.course?.id ?? null}
          classId={deal.class?.id ?? null}
          canAddClass={canAddClass}
          onCreated={onReload}
        />
      )}
      {deal.checkoutUrl && (
        <Button
          variant="outline"
          onClick={() => onNotice("Checkout link is in the Details panel.")}
        >
          Checkout link sent
        </Button>
      )}
    </>
  );
}

// Spec §12.5: stage moves go to the stage route, with the same required
// reason dialog the board uses. A refused move leaves the stage as it was.
function StageControl({
  deal,
  canWrite,
  canConfirmMoney,
  onMoved,
  onNotice,
}: {
  deal: DealDetail;
  canWrite: boolean;
  canConfirmMoney: boolean;
  onMoved: () => void;
  onNotice: (message: React.ReactNode) => void;
}) {
  const [moving, setMoving] = useState(false);
  const [askLost, setAskLost] = useState(false);
  const [error, setError] = useState<{
    message: string;
    missing: string[];
  } | null>(null);

  if (!canWrite) return null;

  async function move(toStage: Stage, lostReasonId?: string) {
    setMoving(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/deals/${encodeURIComponent(deal.id)}/stage`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ toStage, lostReasonId }),
        },
      );
      const body = await res.json();
      if (!res.ok) {
        setError({
          message: body.error?.message ?? "Couldn't move this deal.",
          missing: body.error?.missing ?? [],
        });
        return;
      }
      onNotice(`Moved to ${stageLabel(deal.pipeline, toStage)}.`);
      onMoved();
    } catch {
      setError({
        message: "Couldn't move this deal — check your connection.",
        missing: [],
      });
    } finally {
      setMoving(false);
    }
  }

  return (
    <Panel title="Stage">
      <div className="flex items-center gap-2">
        <label htmlFor="stage" className="sr-only">
          Stage
        </label>
        <select
          id="stage"
          value={deal.stage}
          disabled={moving}
          onChange={(e) => {
            const to = e.target.value as Stage;
            if (to === deal.stage) return;
            if (to === "lost") setAskLost(true);
            else void move(to);
          }}
          className="border-line-strong bg-surface-sunken text-ink focus-visible:outline-focus-ring h-9 w-full rounded-sm border px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          {STAGES[deal.pipeline].map((s) => (
            <option
              key={s}
              value={s}
              disabled={
                deal.pipeline === "corporate" &&
                (s === "won" || deal.stage === "won") &&
                !canConfirmMoney
              }
            >
              {stageLabel(deal.pipeline, s)}
            </option>
          ))}
        </select>
        {moving && <span className="text-ink-muted text-sm">Moving…</span>}
      </div>

      {error && (
        <div role="alert" className="text-danger mt-2 text-sm">
          <p>{error.message}</p>
          {error.missing.length > 0 && (
            <p className="text-ink-muted">
              Still needed: {error.missing.map(fieldLabel).join(", ")}. Add
              {error.missing.length > 1 ? " them" : " it"}, then try again.
            </p>
          )}
        </div>
      )}

      {askLost && (
        <LostReasonDialog
          dealId={deal.id}
          personName={deal.person.name}
          onCancel={() => setAskLost(false)}
          onConfirm={(lostReasonId) => {
            setAskLost(false);
            void move("lost", lostReasonId);
          }}
        />
      )}
    </Panel>
  );
}

const FIELD_LABELS: Record<string, string> = {
  companyId: "company",
  headcount: "headcount",
  fundingType: "funding type",
  hrdcGrantRef: "Grant ID",
  hrdcApprovalDate: "HRDC approval date",
  hrdcDeadlineDate: "submit-by date",
  jd14At: "JD14 received",
  claimedAt: "HRDC claim submitted",
};
const fieldLabel = (f: string) => FIELD_LABELS[f] ?? f;

function EditForm({
  deal,
  onSaved,
  onCancel,
  onReload,
}: {
  deal: DealDetail;
  onSaved: (deal: DealDetail) => void;
  onCancel: () => void;
  onReload: () => void;
}) {
  const [form, setForm] = useState<Form>(() => toForm(deal));
  // The form as the server last gave it to us. "Changed" is measured against
  // this, not against the current props, so a refresh underneath us doesn't
  // make untouched fields look edited.
  const [initial, setInitial] = useState<Form>(() => toForm(deal));
  const [syncedVersion, setSyncedVersion] = useState(deal.version);

  // The deal changed under us — our own save, or a stage move in the panel
  // beside us. Take the server's value for every field the user hasn't
  // touched, and keep what they typed in the ones they have (§9 cross-screen:
  // never lose typed input). Adjusted during render, not in an effect: React
  // re-runs this component before painting, so nothing flashes.
  if (deal.version !== syncedVersion) {
    const next = toForm(deal);
    setSyncedVersion(deal.version);
    setInitial(next);
    setForm((f) => {
      const merged = { ...next };
      for (const k of Object.keys(next) as (keyof Form)[])
        if (f[k] !== initial[k]) merged[k] = f[k];
      return merged;
    });
  }
  const [owners, setOwners] = useState<OwnerOption[]>([]);
  const [courses, setCourses] = useState<
    (Ref & { listPriceMyr: string | null; hrdcFeeMyr: string | null })[]
  >([]);
  const [reasons, setReasons] = useState<{ id: string; labelEn: string }[]>([]);
  const [saving, setSaving] = useState(false);
  // §13: never lose typed input silently — Cancel with changes asks first.
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [error, setError] = useState<{
    message: string;
    stale?: boolean;
  } | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [confirmClose, setConfirmClose] = useState(false);

  useEffect(() => {
    fetch("/api/users/options")
      .then((r) => (r.ok ? r.json() : { data: [] }))
      .then((b) => setOwners(b.data))
      .catch(() => setOwners([]));
    // Active courses only on a picker (§9.5 v1.6); the board filter is the
    // one that lists retired ones.
    fetch("/api/courses?active=true")
      .then((r) => (r.ok ? r.json() : { data: [] }))
      .then((b) =>
        setCourses(
          (
            b.data as {
              id: string;
              nameEn: string;
              listPriceMyr: string | null;
              hrdcFeeMyr: string | null;
            }[]
          ).map((c) => ({
            id: c.id,
            name: c.nameEn,
            listPriceMyr: c.listPriceMyr,
            hrdcFeeMyr: c.hrdcFeeMyr,
          })),
        ),
      )
      .catch(() => setCourses([]));
  }, []);

  // With seats taken, the class follows them (moved by a §9.11 transfer).
  const hasSeats = deal.enrolments.some(
    (e) => !["transferred", "cancelled", "refunded"].includes(e.status),
  );
  const [classes, setClasses] = useState<TransferTarget[]>([]);
  useEffect(() => {
    if (hasSeats || !form.courseId) return;
    let ignore = false;
    fetch(
      `/api/classes?when=upcoming&filter[courseId]=${encodeURIComponent(form.courseId)}&limit=100`,
    )
      .then((r) => (r.ok ? r.json() : { data: [] }))
      .catch(() => ({ data: [] }))
      .then((b) => {
        if (!ignore) setClasses(b.data);
      });
    return () => {
      ignore = true;
    };
  }, [hasSeats, form.courseId]);

  // Only needed while the deal is lost (§12.5 correction).
  useEffect(() => {
    if (deal.stage !== "lost") return;
    fetch("/api/lost-reasons")
      .then((r) => (r.ok ? r.json() : { data: [] }))
      .then((b) => setReasons(b.data))
      .catch(() => setReasons([]));
  }, [deal.stage]);

  const changed = (Object.keys(form) as (keyof Form)[]).filter(
    (k) => form[k] !== initial[k],
  );
  // On the Individual board with HRDC funding already set (reopened, or older
  // than the HRDC board): saving sends the funding again, which moves it.
  const wrongBoard =
    deal.pipeline === "individual" &&
    deal.stage !== "won" &&
    deal.stage !== "lost" &&
    form.fundingType === "hrdc";
  const toSave: (keyof Form)[] =
    wrongBoard && !changed.includes("fundingType")
      ? [...changed, "fundingType"]
      : changed;
  const set = (key: keyof Form) => (value: string) =>
    setForm((f) => ({ ...f, [key]: value }));

  // A starting number for an empty Value field (§12.7).
  const pickedCourse = courses.find((c) => c.id === form.courseId);
  const hrdcValue = form.fundingType === "hrdc";
  const suggestedValue = form.amountMyr.trim()
    ? null
    : suggestDealValue(
        hrdcValue ? pickedCourse?.hrdcFeeMyr : pickedCourse?.listPriceMyr,
        form.headcount,
      );

  // §9 cross-screen: warn before losing typed input.
  useEffect(() => {
    if (!changed.length) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [changed.length]);

  const isHrdc = form.fundingType === "hrdc";

  // §12.6: the reminder exists because the deadline does, so withdrawing the
  // deadline closes it. That is a destructive side effect of an ordinary
  // field edit, so it is confirmed rather than silent (§9 cross-screen).
  const openReminder = deal.tasks.find(
    (t) => t.type === "hrdc_deadline" && !t.doneAt,
  );
  const closesReminder = Boolean(
    openReminder &&
    changed.some(
      (k) =>
        (k === "hrdcDeadlineDate" && form.hrdcDeadlineDate === "") ||
        (k === "fundingType" && form.fundingType !== "hrdc"),
    ),
  );

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!toSave.length) return;
    if (closesReminder) setConfirmClose(true);
    else void save();
  }

  async function save() {
    setSaving(true);
    setError(null);
    setFieldErrors({});

    // Partial: only what changed (§7). "" means clear.
    const patch: Record<string, string | number | null> = {};
    for (const k of toSave) {
      const v = form[k];
      if (k === "headcount") patch.headcount = v === "" ? null : Number(v);
      else patch[k] = v === "" ? null : v;
    }

    try {
      const res = await fetch(`/api/deals/${encodeURIComponent(deal.id)}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...versionHeaders(deal.version),
        },
        body: JSON.stringify(patch),
      });
      const body = await res.json();
      if (!res.ok) {
        // Never lose typed input on a failed save (§9 cross-screen).
        const missing: string[] = body.error?.missing ?? [];
        setError({
          message: body.error?.message ?? "Couldn't save.",
          stale: body.error?.code === "stale_edit",
        });
        setFieldErrors({
          ...(body.error?.fields ?? {}),
          ...Object.fromEntries(
            missing.map((f) => [f, `${fieldLabel(f)} is needed at this stage`]),
          ),
        });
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
    <form onSubmit={onSubmit} className="space-y-3" noValidate>
      {error && (
        <div
          role="alert"
          className="bg-danger-soft text-danger rounded-md p-3 text-sm"
        >
          <p>{error.message}</p>
          {error.stale && (
            <Button
              type="button"
              variant="outline"
              className="mt-2"
              onClick={onReload}
            >
              Reload the deal
            </Button>
          )}
        </div>
      )}

      {/* Read-only: changing either would make this a different deal. */}
      <ReadOnlyRow label="Pipeline" value={pipelineLabel(deal.pipeline)} />
      <ReadOnlyRow label="Person" value={deal.person.name} />

      <Field id="courseId" label="Course" error={fieldErrors.courseId}>
        <Select
          id="courseId"
          value={form.courseId}
          onChange={(courseId) => {
            // A class belongs to one course. Back on the deal's own course,
            // its own class comes back too.
            setClasses([]);
            setForm((f) => ({
              ...f,
              courseId,
              classId:
                hasSeats || courseId === initial.courseId
                  ? initial.classId
                  : "",
            }));
          }}
          placeholder="No course"
          options={courses.map((c) => ({ value: c.id, label: c.name }))}
          // A course that is now inactive still shows while it is the
          // deal's own (the picker lists active ones only).
          extra={
            deal.course && !courses.some((c) => c.id === deal.course!.id)
              ? {
                  value: deal.course.id,
                  label: `${deal.course.name} (inactive)`,
                }
              : undefined
          }
        />
      </Field>

      {hasSeats ? (
        <ReadOnlyRow
          label="Class"
          value={deal.class?.name ?? null}
          hint="Participants already have seats. To change it, transfer them."
        />
      ) : (
        <Field id="classId" label="Class" error={fieldErrors.classId}>
          <Select
            id="classId"
            value={form.classId}
            onChange={set("classId")}
            placeholder={
              !form.courseId
                ? "Pick the course first"
                : classes.length
                  ? "No class"
                  : "No upcoming class"
            }
            options={classes.map((c) => ({
              value: c.id,
              label: `${classFullName(c)} (${c.seatsAvailable} seats left)`,
            }))}
            // The deal's own class, when it is not an upcoming one.
            extra={
              deal.class &&
              form.courseId === initial.courseId &&
              !classes.some((c) => c.id === deal.class!.id)
                ? { value: deal.class.id, label: deal.class.name }
                : undefined
            }
          />
        </Field>
      )}

      <Field id="companyId" label="Company" error={fieldErrors.companyId}>
        {/* A corporate deal needs one before it can leave New (§12.5),
            so it must be possible to attach one here, not only clear it. */}
        <CompanySelect
          value={form.companyId}
          currentName={deal.company?.name ?? null}
          onChange={(companyId) => set("companyId")(companyId)}
        />
      </Field>

      <Field id="headcount" label="Headcount" error={fieldErrors.headcount}>
        <Input
          id="headcount"
          type="number"
          min={1}
          step={1}
          value={form.headcount}
          onChange={(e) => set("headcount")(e.target.value)}
        />
      </Field>

      <Field id="amountMyr" label="Value (MYR)" error={fieldErrors.amountMyr}>
        <Input
          id="amountMyr"
          inputMode="decimal"
          placeholder="e.g. 4500"
          value={form.amountMyr}
          onChange={(e) => set("amountMyr")(e.target.value)}
        />
        {/* §12.7: the value is sales' own forecast and revenue never comes
            from it, so this only offers a number to start from — the course
            list price, times the headcount on a corporate deal. Shown while
            the field is empty; it never overwrites a typed figure and never
            follows a later price change. */}
        {suggestedValue && (
          <p className="text-ink-muted text-xs">
            <button
              type="button"
              className="text-blue-ink underline"
              onClick={() => set("amountMyr")(suggestedValue.amount)}
            >
              Use {formatMoneyMyr(suggestedValue.amount)}
            </button>{" "}
            —{" "}
            {suggestedValue.seats > 1
              ? `${hrdcValue ? "HRDC fee" : "list price"} × ${suggestedValue.seats} seats`
              : hrdcValue
                ? "the course's HRDC fee"
                : "the course list price, before any discount"}
          </p>
        )}
      </Field>

      <Field
        id="fundingType"
        label="Funding type"
        error={fieldErrors.fundingType}
      >
        <Select
          id="fundingType"
          value={form.fundingType}
          onChange={set("fundingType")}
          placeholder="Not set"
          options={FUNDING_TYPES.map((f) => ({
            value: f,
            label: FUNDING_LABELS[f],
          }))}
        />
        {(wrongBoard ||
          (deal.pipeline === "corporate" &&
            deal.stage === "new" &&
            changed.includes("fundingType") &&
            !isHrdc &&
            form.fundingType !== "")) && (
          <p className="text-ink-muted text-xs">
            Saving moves this deal to the{" "}
            {pipelineLabel(isHrdc ? "corporate" : "individual")} board, in New.
          </p>
        )}
      </Field>

      {/* §12.6: HRDC fields belong to HRDC funding. They appear as soon as
          the select changes. */}
      {isHrdc && (
        <fieldset className="border-line space-y-3 rounded-md border p-3">
          <legend className="text-ink-muted px-1 text-xs">HRDC grant</legend>
          <Field
            id="hrdcGrantRef"
            label="Grant ID (optional)"
            error={fieldErrors.hrdcGrantRef}
          >
            <Input
              id="hrdcGrantRef"
              value={form.hrdcGrantRef}
              onChange={(e) => set("hrdcGrantRef")(e.target.value)}
            />
          </Field>
          <Field
            id="hrdcApprovalDate"
            label="Approval date (optional)"
            error={fieldErrors.hrdcApprovalDate}
          >
            <DateField
              id="hrdcApprovalDate"
              value={form.hrdcApprovalDate}
              onChange={(v) => set("hrdcApprovalDate")(v)}
            />
          </Field>
          <Field
            id="hrdcDeadlineDate"
            label="Submit by"
            error={fieldErrors.hrdcDeadlineDate}
          >
            <DateField
              id="hrdcDeadlineDate"
              value={form.hrdcDeadlineDate}
              onChange={(v) => set("hrdcDeadlineDate")(v)}
            />
          </Field>
          <p className="text-ink-muted text-xs">
            A submit-by date creates a reminder task for the owner until the
            Grant ID or the approval is in. Clearing it closes the reminder.
          </p>
        </fieldset>
      )}

      <Field id="ownerId" label="Owner" error={fieldErrors.ownerId}>
        <Select
          id="ownerId"
          value={form.ownerId}
          onChange={set("ownerId")}
          placeholder="Unassigned"
          options={owners.map((o) => ({ value: o.id, label: o.fullName }))}
        />
      </Field>

      {/* §12.5: a correction on an already-lost deal; it cannot be cleared. */}
      {deal.stage === "lost" && (
        <Field
          id="lostReasonId"
          label="Lost reason"
          required
          error={fieldErrors.lostReasonId}
        >
          <Select
            id="lostReasonId"
            value={form.lostReasonId}
            onChange={set("lostReasonId")}
            options={reasons.map((r) => ({ value: r.id, label: r.labelEn }))}
            extra={
              deal.lostReason &&
              !reasons.some((r) => r.id === deal.lostReason!.id)
                ? {
                    value: deal.lostReason.id,
                    label: `${deal.lostReason.labelEn} (retired)`,
                  }
                : undefined
            }
          />
        </Field>
      )}

      {deal.checkoutUrl && (
        <p className="text-ink-muted text-sm">
          Checkout link:{" "}
          <a
            href={deal.checkoutUrl}
            className="text-blue-ink underline"
            rel="noreferrer"
            target="_blank"
          >
            open
          </a>
          {deal.checkoutSentAt && ` — sent ${formatDate(deal.checkoutSentAt)}`}
        </p>
      )}

      <div className="flex items-center gap-3 pt-1">
        <Button type="submit" disabled={saving || !toSave.length}>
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

      {/* Cancelling sends nothing and leaves the typed values alone. */}
      {confirmClose && openReminder && (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setConfirmClose(false)}
          title="This closes the HRDC reminder"
          body={
            <>
              <p>
                {form.fundingType !== "hrdc"
                  ? "This deal is no longer HRDC funded, so its submit-by reminder no longer applies."
                  : "Without a submit-by date the reminder has no due date."}
              </p>
              <p>
                <strong>{openReminder.title}</strong>, due{" "}
                {openReminder.dueAt ? formatDate(openReminder.dueAt) : "—"},
                assigned to {openReminder.assignedTo ?? "nobody"}, will be
                closed.
              </p>
            </>
          }
          confirmLabel="Save and close reminder"
          tone="primary"
          onConfirm={async () => {
            setConfirmClose(false);
            await save();
          }}
        />
      )}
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

function ReadOnlyDetails({ deal }: { deal: DealDetail }) {
  const rows: [string, string | null][] = [
    ["Pipeline", pipelineLabel(deal.pipeline)],
    ["Person", deal.person.name],
    ["Company", deal.company?.name ?? null],
    ["Course", deal.course?.name ?? null],
    ["Class", deal.class?.name ?? null],
    ["Headcount", deal.headcount == null ? null : String(deal.headcount)],
    ["Value", deal.amountMyr ? dealValueLabel(deal.amountMyr) : null],
    [
      "Funding type",
      deal.fundingType ? FUNDING_LABELS[deal.fundingType] : null,
    ],
    ["Grant ID", deal.hrdcGrantRef],
    [
      "HRDC approval",
      deal.hrdcApprovalDate && formatDate(deal.hrdcApprovalDate),
    ],
    [
      "HRDC submit by",
      deal.hrdcDeadlineDate && formatDate(deal.hrdcDeadlineDate),
    ],
    ["Owner", deal.owner?.name ?? null],
    ["Lost reason", deal.lostReason?.labelEn ?? null],
  ];
  return (
    <div className="space-y-3">
      <dl className="grid grid-cols-[9rem_1fr] gap-x-4 gap-y-2 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-ink-muted">{k}</dt>
            <dd className="whitespace-pre-wrap capitalize">{v ?? "—"}</dd>
          </div>
        ))}
      </dl>
      {/* The header's "Checkout link sent" points here, so the link shows
          whether or not the form is open. */}
      {deal.checkoutUrl && (
        <p className="text-ink-muted text-sm">
          Checkout link:{" "}
          <a
            href={deal.checkoutUrl}
            className="text-blue-ink underline"
            rel="noreferrer"
            target="_blank"
          >
            open
          </a>
          {deal.checkoutSentAt && ` — sent ${formatDate(deal.checkoutSentAt)}`}
        </p>
      )}
    </div>
  );
}

function ReadOnlyRow({
  label: text,
  value,
  hint,
}: {
  label: string;
  value: string | null;
  hint?: string;
}) {
  return (
    <div className="space-y-1">
      <span className="text-ink text-sm font-medium">{text}</span>
      <p className="text-ink-muted text-sm capitalize">
        {value ?? (hint ? "" : "—")}
        {hint && (
          <span className="normal-case">
            {value && " — "}
            {hint}
          </span>
        )}
      </p>
    </div>
  );
}

function Field({
  id,
  label: text,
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
        {text}
        {required && <span className="text-danger"> *</span>}
      </label>
      {children}
      {error && <p className="text-danger text-xs">{error}</p>}
    </div>
  );
}

function Select({
  id,
  value,
  onChange,
  options,
  placeholder,
  extra,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  placeholder?: string;
  // A value the deal already holds that the picker wouldn't list.
  extra?: { value: string; label: string };
}) {
  return (
    <select
      id={id}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="border-line-strong bg-surface-sunken text-ink focus-visible:outline-focus-ring h-9 w-full rounded-sm border px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2"
    >
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {extra && <option value={extra.value}>{extra.label}</option>}
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}
