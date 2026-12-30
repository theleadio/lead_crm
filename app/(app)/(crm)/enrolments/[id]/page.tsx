import Link from "next/link";
import { formatMoneyMyr } from "@/lib/format/money";
import { notFound } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { BackLink, DetailHeader, Panel, Row } from "@/components/detail-kit";
import { clientIp, writeAudit } from "@/lib/audit";
import { getCurrentUser } from "@/lib/auth/current-user";
import {
  canAddPersonStandalone,
  canEditEnrolmentPrice,
  canWriteEnrolment,
  permissionFor,
} from "@/lib/auth/permissions";
import { classLabel, enumLabel } from "@/lib/classes/types";
import { getEnrolment } from "@/lib/enrolments/service";
import {
  ENROLMENT_STATUS_BADGE,
  type EnrolmentDetail,
} from "@/lib/enrolments/types";
import {
  PAYMENT_STATUS_LABEL,
  groupIncludedText,
} from "@/lib/enrolments/payment-status-label";
import { statusMoves } from "@/lib/enrolments/status-rules";
import { signedUpText } from "@/lib/enrolments/signed-up-text";
import { formatDate, formatDateRange, formatDateTime } from "@/lib/format/date";
import { canRecordPayment } from "@/lib/payments/service";
import { AddTask } from "../../tasks/task-dialog";
import { CancelEnrolment } from "./cancel-enrolment";
import { EditEnrolment } from "./edit-enrolment";
import { AddProof } from "./add-proof";
import { RecordPayment } from "./record-payment";
import { StatusControl } from "./status-control";
import { TransferDialog } from "./transfer-dialog";

// Spec §9.11 Enrolment detail. Server-rendered like §9.10: the panels are
// decided here from §6, so a role without payment read never has payment rows
// in the page it is sent. Seats and class status are read, never written
// (§12.1, §12.11).

const NOT_SET = "Not set";
const value = (v: string | number | null | undefined) =>
  v === null || v === undefined || String(v).trim() === ""
    ? NOT_SET
    : String(v);

export default async function EnrolmentDetailPage(
  props: PageProps<"/enrolments/[id]">,
) {
  const user = await getCurrentUser();
  if (!user) notFound();
  // §6 enrolment row: marketing and part_time have no access at all, and the
  // denial is audit-logged like any other (§6, §13).
  if (!permissionFor(user, "enrolment", "read").allowed) {
    await writeAudit({
      userId: user.id,
      action: "permission_denied",
      entity: "enrolment",
      entityId: null,
      before: null,
      after: { route: "/enrolments/[id]", method: "GET" },
      ip: clientIp(null),
    }).catch((err) => console.error("permission_denied audit failed", err));
    notFound();
  }

  const { id } = await props.params;
  const enrolment = await getEnrolment(id, user);
  if (!enrolment) notFound();

  const canWrite = canWriteEnrolment(user);
  const moves = statusMoves(enrolment.status);

  return (
    <div className="space-y-6">
      {/* §9 cross-screen: this link means "up to this record's own list",
          not "back". It reads the same on every visit, whether the enrolment
          was opened from the §9.10 Roster, the §9.11 list or the §9.2
          Enrolments panel. Where the reader came from is the browser's Back
          button, which knows the real history; the class is one click away
          below, by its code. */}
      <BackLink href="/enrolments" label="Enrolments" />
      <EnrolmentHeader
        enrolment={enrolment}
        canWrite={canWrite}
        canAddPerson={canAddPersonStandalone(user)}
        // The IC number is the person's, so the person row decides.
        canEditIc={permissionFor(user, "person", "write").allowed}
        canEditPrice={canEditEnrolmentPrice(user)}
        taskWrite={permissionFor(user, "task", "write")}
        viewerId={user.id}
      />

      <div className="grid min-w-0 gap-6 lg:grid-cols-2 [&>*]:min-w-0">
        <Panel title="Person and class">
          <Row>
            <span className="text-ink-muted">Person</span>
            <span>
              <Link
                href={`/people/${enrolment.personId}`}
                className="text-blue-ink hover:underline"
              >
                {enrolment.personName}
              </Link>
            </span>
          </Row>
          <Row>
            <span className="text-ink-muted">IC number</span>
            <span>{value(enrolment.icNumber)}</span>
          </Row>
          {enrolment.companyName && (
            <Row>
              <span className="text-ink-muted">Company</span>
              <span>{enrolment.companyName}</span>
            </Row>
          )}
          {enrolment.dealId && permissionFor(user, "deal", "read").allowed && (
            <Row>
              <span className="text-ink-muted">Deal</span>
              <Link
                href={`/deals/${enrolment.dealId}`}
                className="text-blue-ink hover:underline"
              >
                Open the deal
              </Link>
            </Row>
          )}
          {enrolment.bookerPersonId && (
            <Row>
              <span className="text-ink-muted">Booked by</span>
              <Link
                href={`/people/${enrolment.bookerPersonId}`}
                className="text-blue-ink hover:underline"
              >
                {enrolment.bookerName}
              </Link>
            </Row>
          )}
          <Row>
            <span className="text-ink-muted">Class</span>
            <span>
              <Link
                href={`/classes/${enrolment.classId}`}
                title={enrolment.classCode}
                className="text-blue-ink hover:underline"
              >
                {classLabel(
                  enrolment.classCode,
                  enrolment.courseName,
                  enrolment.classLanguage,
                )}
              </Link>
            </span>
          </Row>
          <Row>
            <span className="text-ink-muted">Dates</span>
            <span>
              {formatDateRange(
                enrolment.classStartDate,
                enrolment.classEndDate,
              )}
            </span>
          </Row>
          <Row>
            <span className="text-ink-muted">Seats in this class</span>
            <span>
              {enrolment.seatsAvailable} of {enrolment.capacity} available
            </span>
          </Row>
          <Row>
            <span className="text-ink-muted">Signed up on</span>
            <span>{signedUpText(enrolment)}</span>
          </Row>
          {enrolment.signupSource && (
            <Row>
              <span className="text-ink-muted">Source</span>
              <span>{enrolment.signupSource}</span>
            </Row>
          )}
          <Row>
            <span className="text-ink-muted">Remark</span>
            <span className="min-w-0 break-words">
              {value(enrolment.remark)}
            </span>
          </Row>
        </Panel>

        <Panel title="Place and money">
          <Row>
            <span className="text-ink-muted">Status</span>
            <span>{enumLabel(enrolment.status)}</span>
          </Row>
          <Row>
            <span className="text-ink-muted">Who is paying</span>
            <span className="min-w-0 break-words">
              {enumLabel(enrolment.payerType)}
              {enrolment.payerType === "company" && enrolment.companyName && (
                <>
                  {" - "}
                  {permissionFor(user, "person", "read").allowed ? (
                    <Link
                      href={`/companies/${enrolment.companyId}`}
                      className="text-blue-ink hover:underline"
                    >
                      {enrolment.companyName}
                    </Link>
                  ) : (
                    enrolment.companyName
                  )}
                </>
              )}
            </span>
          </Row>
          <Row>
            <span className="text-ink-muted">Price (MYR)</span>
            {/* §12.7: the snapshot taken at purchase, not the class's price. */}
            <span>
              {groupIncludedText(
                enrolment.pricePaidMyr,
                enrolment.coveredByName ? "covered" : null,
                enrolment.coveredByName,
              ) ??
                (enrolment.pricePaidMyr
                  ? formatMoneyMyr(enrolment.pricePaidMyr)
                  : "Not recorded")}
            </span>
          </Row>
          {enrolment.payments && (
            <Row>
              <span className="text-ink-muted">Payment</span>
              <span>
                {enrolment.payments.some((x) => x.status === "succeeded")
                  ? "Paid"
                  : enrolment.payments.some((x) => x.status === "pending")
                    ? "Pending"
                    : enrolment.payments.some((x) =>
                          x.status.includes("refunded"),
                        )
                      ? "Refunded"
                      : enrolment.coveredByName
                        ? `Paid, covered by ${enrolment.coveredByName}'s payment`
                        : enrolment.paidOnEarlierSeat
                          ? "Paid on the earlier seat"
                          : PAYMENT_STATUS_LABEL[
                              enrolment.paymentStatus ?? "unpaid"
                            ]}
                {enrolment.paidOnEarlierSeat &&
                  !enrolment.payments.some((x) => x.status === "succeeded") && (
                    <span className="block text-xs">
                      <Link
                        href={`/enrolments/${enrolment.paidOnEarlierSeat.enrolmentId}`}
                        className="text-blue-ink hover:underline"
                      >
                        {enrolment.paidOnEarlierSeat.classLabel}
                      </Link>{" "}
                      (the payment stays there, counted once)
                    </span>
                  )}
              </span>
            </Row>
          )}
          {enrolment.onboardingStep > 0 && (
            <Row>
              <span className="text-ink-muted">Onboarding step</span>
              <span>{enrolment.onboardingStep}</span>
            </Row>
          )}
          {enrolment.certificateNo && (
            <Row>
              <span className="text-ink-muted">Certificate number</span>
              <span>{enrolment.certificateNo}</span>
            </Row>
          )}
          {enrolment.progressPct !== null && (
            <Row>
              <span className="text-ink-muted">Course progress (from LMS)</span>
              <span>{enrolment.progressPct}%</span>
            </Row>
          )}
          {enrolment.status === "reserved" && (
            <Row>
              <span className="text-ink-muted">Seat held until</span>
              <span>
                {enrolment.seatReservedUntil
                  ? formatDateTime(enrolment.seatReservedUntil)
                  : NOT_SET}
              </span>
            </Row>
          )}
          {enrolment.status === "cancelled" && (
            <Row>
              <span className="text-ink-muted">Cancelled because</span>
              <span>{value(enrolment.cancelledReason)}</span>
            </Row>
          )}
          {enrolment.completedAt && (
            <Row>
              <span className="text-ink-muted">Completed on</span>
              <span>{formatDate(enrolment.completedAt)}</span>
            </Row>
          )}
          {enrolment.transferredToEnrolmentId && (
            <Row>
              <span className="text-ink-muted">Transferred to</span>
              <span>
                <Link
                  href={`/enrolments/${enrolment.transferredToEnrolmentId}`}
                  title={enrolment.transferredToClassCode ?? undefined}
                  className="text-blue-ink hover:underline"
                >
                  {enrolment.transferredToClassName}
                </Link>
              </span>
            </Row>
          )}
        </Panel>

        {/* §6 payment row: absent, not empty, for a role without access. */}
        {enrolment.payments && (
          // No `empty` here: §13 wants an empty state that offers the next
          // action, and Panel's own one would hide the Record payment control
          // exactly when there is nothing recorded yet.
          <Panel title="Payments">
            {enrolment.payments.length === 0 && (
              <p className="text-ink-muted text-sm">
                No payments recorded yet.
              </p>
            )}
            {enrolment.payments.map((payment) => (
              <Row key={payment.id}>
                <span className="text-ink-muted">
                  {enumLabel(payment.method)}
                  {/* §9.12: one reference covers every payment of one
                      corporate invoice, so it sits with the method. */}
                  <span className="block text-xs">
                    {value(payment.referenceNo)}
                  </span>
                </span>
                <span>{payment.amountMyr}</span>
                <span>{enumLabel(payment.status)}</span>
                <span>
                  {payment.paidAt ? formatDate(payment.paidAt) : NOT_SET}
                </span>
                <span>
                  {payment.receiptUrl ? (
                    <a
                      href={payment.receiptUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-blue-ink hover:underline"
                    >
                      Receipt
                    </a>
                  ) : (
                    NOT_SET
                  )}
                </span>
                <span>
                  {payment.hasProof ? (
                    // §14: the link mints a short-lived signed URL per click
                    // and the read is audited (§6) — no URL sits in this page.
                    <a
                      href={`/api/payments/${payment.id}/proof`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-blue-ink hover:underline"
                    >
                      Proof
                    </a>
                  ) : ["bank_transfer", "hrdc", "invoice"].includes(
                      payment.method,
                    ) ? (
                    <span className="flex items-center gap-2">
                      <Badge>No proof</Badge>
                      {canRecordPayment(user) && (
                        <AddProof
                          paymentId={payment.id}
                          enrolmentId={enrolment.id}
                        />
                      )}
                    </span>
                  ) : (
                    NOT_SET
                  )}
                </span>
              </Row>
            ))}
            {/* §6 payment row: operations and super_admin record a payment;
                management and sales may read money but never add it. */}
            {canRecordPayment(user) && (
              <div className="pt-3">
                <RecordPayment
                  enrolmentId={enrolment.id}
                  version={enrolment.version}
                  pricePaidMyr={enrolment.pricePaidMyr}
                  existingPaid={enrolment.payments
                    .filter((x) => x.status === "succeeded")
                    .map((x) => formatMoneyMyr(x.amountMyr))}
                />
              </div>
            )}
          </Panel>
        )}

        {canWrite && (
          <Panel title="Change this enrolment">
            <p className="text-ink-muted mb-3 text-sm">
              Only the statuses allowed from {enumLabel(enrolment.status)} are
              offered. Refunds are handled in Stripe, not here.
            </p>
            <div className="flex flex-wrap items-start gap-2">
              <StatusControl
                id={enrolment.id}
                version={enrolment.version}
                // Cancelling needs a reason, so it has its own dialog.
                moves={moves.filter((s) => s !== "cancelled")}
                paymentRecorded={
                  enrolment.payments === null
                    ? null
                    : // Money arrived, even if part of it went back.
                      enrolment.payments.some(
                        (p) =>
                          p.status === "succeeded" ||
                          p.status === "partially_refunded",
                      )
                }
              />
              <TransferDialog
                id={enrolment.id}
                version={enrolment.version}
                status={enrolment.status}
                classId={enrolment.classId}
                courseId={enrolment.classCourseId}
              />
              {moves.includes("cancelled") && (
                <CancelEnrolment
                  id={enrolment.id}
                  version={enrolment.version}
                  personName={enrolment.personName}
                  classDisplayName={classLabel(
                    enrolment.classCode,
                    enrolment.courseName,
                    enrolment.classLanguage,
                  )}
                  hasPayments={Boolean(enrolment.payments?.length)}
                />
              )}
            </div>
          </Panel>
        )}
      </div>
    </div>
  );
}

// §9.11 header: who, where, and the stored status — nothing recomputed here.
function EnrolmentHeader({
  enrolment,
  canWrite,
  canAddPerson,
  canEditIc,
  canEditPrice,
  taskWrite,
  viewerId,
}: {
  enrolment: EnrolmentDetail;
  canWrite: boolean;
  canAddPerson: boolean;
  canEditIc: boolean;
  canEditPrice: boolean;
  // §9.14 Add task: the §6 task row, not the enrolment row.
  taskWrite: { allowed: boolean; assignedOnly: boolean };
  viewerId: string;
}) {
  return (
    <DetailHeader
      title={
        <span className="flex flex-wrap items-center gap-3">
          {enrolment.personName}
          <Badge
            variant={ENROLMENT_STATUS_BADGE[enrolment.status] ?? "secondary"}
          >
            {enumLabel(enrolment.status)}
          </Badge>
        </span>
      }
      meta={
        <>
          <span>
            {classLabel(
              enrolment.classCode,
              enrolment.courseName,
              enrolment.classLanguage,
            )}
          </span>
          <span>
            {formatDateRange(enrolment.classStartDate, enrolment.classEndDate)}
          </span>
          {!canWrite && !canEditIc && !canEditPrice && <span>Read-only</span>}
        </>
      }
      actions={
        <>
          {taskWrite.allowed && (
            <AddTask
              link={{ enrolmentId: enrolment.id }}
              viewerId={viewerId}
              assignedOnly={taskWrite.assignedOnly}
            />
          )}
          {(canWrite || canEditIc || canEditPrice) && (
            <EditEnrolment
              enrolment={enrolment}
              canWrite={canWrite}
              canEditIc={canEditIc}
              canEditPrice={canEditPrice}
              canAddPerson={canAddPerson}
            />
          )}
        </>
      }
    />
  );
}
