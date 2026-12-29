import { writeAudit } from "../audit.ts";
import { paymentStatusSql } from "./payment-status.ts";
import type { PaymentStatus } from "./payment-status-label.ts";
import {
  canEditEnrolmentPrice,
  canWriteEnrolment,
  permissionFor,
  requirePermission,
  type Viewer,
} from "../auth/permissions.ts";
import { SEAT_STATUSES, seatCountSql } from "../classes/seats.ts";
import { classLabel } from "../classes/types.ts";
import { updatePerson } from "../people/detail-service.ts";
import { isUuid } from "../people/service.ts";
import { displayName } from "../people/types.ts";
import { linkParticipants } from "../deals/company-link.ts";
import { confirmHrdcSeats } from "../deals/hrdc-seats.ts";
import { emailConfirmedSeat } from "../classes/onboarding.ts";
import { autoWonForEnrolment } from "../deals/auto-won.ts";
import { db, withTransaction } from "../sql.ts";
import type {
  EnrolmentCreate,
  EnrolmentDetailsBody,
  EnrolmentPriceBody,
  EnrolmentStatusBody,
  EnrolmentTransferBody,
} from "../validation/enrolment.ts";
import type {
  EnrolmentDetail,
  EnrolmentPaymentRow,
  SheetPayment,
} from "./types.ts";
import {
  canChangeTo,
  canTransfer,
  statusMoves,
  type EnrolmentStatus,
} from "./status-rules.ts";

// Service layer for §9.11 Enrolment detail (§7.1 GET /api/enrolments/:id).
// Every enrolment write in the app comes through this file, so §12.4 and the
// §12.1 seat rule are decided once (design 1). Seats and class status stay the
// database's: nothing here writes a `class` row (§12.1, §12.11).

// §6 enrolment row: super_admin, management, sales, support and operations
// read. Marketing and part_time have no access at all, so this throws and the
// route turns it into an audited 403.
export async function getEnrolment(
  id: string,
  viewer: Viewer,
): Promise<EnrolmentDetail | null> {
  requirePermission(viewer, "enrolment", "read");
  if (!isUuid(id)) return null;
  const sql = db();
  const [r] = await sql`
    SELECT e.id, e.version, e.status, e.payer_type, e.person_id, e.deal_id,
           e.booker_person_id, e.price_paid_myr, e.onboarding_step,
           e.certificate_no, e.progress_pct, e.seat_reserved_until, e.cancelled_reason,
           e.completed_at, e.transferred_to_enrolment_id, e.created_at,
           e.sheet_payment, ${paymentStatusSql(sql)} AS payment_status,
           coalesce(dc.legal_name, cur.legal_name) AS company_name,
           coalesce(dc.id, cur.id) AS company_id,
           e.remark, e.signed_up_at, e.signup_source,
           st.occurred_at AS touch_at, st.utm_source AS touch_utm_source,
           st.channel AS touch_channel, st.form_name AS touch_form,
           -- Phones are read only to stand in for a missing name (§11.2);
           -- displayName() below decides what leaves this function.
           p.full_name, p.phone, p.ic_number, p.version AS person_version,
           b.full_name AS booker_full_name, b.phone AS booker_phone,
           c.id AS class_id, c.code AS class_code, c.course_id,
           c.language AS class_language,
           c.capacity, c.status AS class_status,
           to_char(c.start_date, 'YYYY-MM-DD') AS class_start_date,
           to_char(c.end_date, 'YYYY-MM-DD') AS class_end_date,
           co.name_en AS course_name,
           tc.code AS transferred_to_class_code,
           tc.language AS transferred_to_class_language,
           tco.name_en AS transferred_to_course_name,
           ${seatCountSql(sql, false)} AS confirmed_count,
           ${seatCountSql(sql, true)} AS reserved_count
    FROM enrolment e
    JOIN person p ON p.id = e.person_id
    JOIN class c ON c.id = e.class_id
    JOIN course co ON co.id = c.course_id
    LEFT JOIN person b ON b.id = e.booker_person_id
    LEFT JOIN deal d ON d.id = e.deal_id
    -- As on the roster: the deal's company, else the one they work for now.
    LEFT JOIN company dc ON dc.id = d.company_id AND dc.deleted_at IS NULL
      AND d.deleted_at IS NULL
    LEFT JOIN LATERAL (
      SELECT cc.id, cc.legal_name
      FROM company_membership m JOIN company cc ON cc.id = m.company_id
      WHERE m.person_id = p.id AND m.end_date IS NULL AND cc.deleted_at IS NULL
      ORDER BY m.created_at LIMIT 1) cur ON true
    LEFT JOIN touchpoint st ON st.id = d.source_touchpoint_id
    LEFT JOIN enrolment te ON te.id = e.transferred_to_enrolment_id
    LEFT JOIN class tc ON tc.id = te.class_id
    LEFT JOIN course tco ON tco.id = tc.course_id
    WHERE e.id = ${id}`;
  if (!r) return null;

  const capacity = r.capacity as number;
  const confirmedCount = r.confirmed_count as number;
  const reservedCount = r.reserved_count as number;
  const payments = await readPayments(id, r.deal_id as string | null, viewer);
  return {
    id: r.id as string,
    // bigint comes back as a string from postgres.js.
    version: Number(r.version),
    status: r.status as EnrolmentStatus,
    payerType: r.payer_type as string,
    companyName: (r.company_name as string | null) ?? null,
    companyId: (r.company_id as string | null) ?? null,
    sheetPayment: (r.sheet_payment as SheetPayment | null) ?? null,
    personId: r.person_id as string,
    personName: displayName(r.full_name as string, r.phone as string | null),
    icNumber: r.ic_number as string | null,
    personVersion: Number(r.person_version),
    remark: r.remark as string | null,
    bookerPersonId: r.booker_person_id as string | null,
    bookerName:
      r.booker_person_id === null
        ? null
        : displayName(
            r.booker_full_name as string | null,
            r.booker_phone as string | null,
          ),
    dealId: r.deal_id as string | null,
    classId: r.class_id as string,
    classCode: r.class_code as string,
    courseName: r.course_name as string,
    classLanguage: r.class_language as string,
    classStartDate: r.class_start_date as string,
    classEndDate: r.class_end_date as string,
    classCourseId: r.course_id as string,
    classStatus: r.class_status as string,
    capacity,
    confirmedCount,
    reservedCount,
    // An oversold class reports no seats left rather than a negative number,
    // as the §9.8 list does (§12.1).
    seatsAvailable: Math.max(0, capacity - confirmedCount - reservedCount),
    // §12.7: the snapshot taken at purchase, as a decimal string (§4). Never
    // the class's current price.
    pricePaidMyr: r.price_paid_myr === null ? null : String(r.price_paid_myr),
    onboardingStep: r.onboarding_step as number,
    certificateNo: r.certificate_no as string | null,
    progressPct: r.progress_pct as number | null,
    seatReservedUntil: iso(r.seat_reserved_until),
    cancelledReason: r.cancelled_reason as string | null,
    completedAt: iso(r.completed_at),
    transferredToEnrolmentId: r.transferred_to_enrolment_id as string | null,
    transferredToClassCode: r.transferred_to_class_code as string | null,
    transferredToClassName:
      r.transferred_to_class_code === null
        ? null
        : classLabel(
            r.transferred_to_class_code as string,
            r.transferred_to_course_name as string,
            r.transferred_to_class_language as string,
          ),
    createdAt: iso(r.created_at) as string,
    signedUpAt: (iso(r.signed_up_at) ??
      iso(r.touch_at) ??
      iso(r.created_at)) as string,
    signupSource:
      (r.signup_source as string | null) ??
      (r.touch_utm_source as string | null) ??
      (r.touch_form as string | null) ??
      (r.touch_channel as string | null),
    // §6 payment row: null where the viewer may not read payments at all, so
    // no access and an empty list read differently on screen.
    payments,
    paymentStatus: payments ? (r.payment_status as PaymentStatus) : null,
    paidOnEarlierSeat: await paidOnEarlierSeat(id),
    coveredByName: await coveredBy(
      id,
      r.booker_person_id as string | null,
      r.class_id as string,
    ),
  };
}

// After a transfer the payment stays on the old, Transferred seat (so revenue
// counts it once). This finds that seat so the new one can say so.
async function paidOnEarlierSeat(
  id: string,
): Promise<{ enrolmentId: string; classLabel: string } | null> {
  const [r] = await db()`
    SELECT s.id, c.code, co.name_en, c.language::text AS language
    FROM enrolment s
    JOIN class c ON c.id = s.class_id
    JOIN course co ON co.id = c.course_id
    WHERE s.transferred_to_enrolment_id = ${id}
      AND EXISTS (SELECT 1 FROM payment pay
                  WHERE pay.enrolment_id = s.id AND pay.status = 'succeeded')
    LIMIT 1`;
  return r
    ? {
        enrolmentId: r.id as string,
        classLabel: classLabel(
          r.code as string,
          r.name_en as string,
          r.language as string,
        ),
      }
    : null;
}

// A companion (booker_person_id set) is covered when the buyer's seat in the
// same class holds a succeeded payment. Shown on the page only; the payment
// stays on the buyer's seat, so revenue counts it once.
async function coveredBy(
  id: string,
  bookerPersonId: string | null,
  classId: string,
): Promise<string | null> {
  if (!bookerPersonId) return null;
  const [r] = await db()`
    SELECT p.full_name FROM enrolment be
    JOIN person p ON p.id = ${bookerPersonId}
    JOIN enrolment me ON me.id = ${id}
    WHERE (be.person_id = ${bookerPersonId}
           OR (be.booker_person_id = ${bookerPersonId}
               AND me.price_paid_myr = 0 AND be.price_paid_myr > 0))
      AND be.class_id = ${classId} AND be.id <> ${id}
      AND EXISTS (SELECT 1 FROM payment pay
                  WHERE pay.enrolment_id = be.id AND pay.status = 'succeeded')
    LIMIT 1`;
  return r ? (r.full_name as string) : null;
}

// The payments recorded against this enrolment (§5 `payment`). Narrower than
// the §9.2 read, which reaches a person's payments through their deals too;
// the §6 sales rule is the same line in both, and the test below is what keeps
// them from drifting (design 9).
async function readPayments(
  enrolmentId: string,
  dealId: string | null,
  viewer: Viewer,
): Promise<EnrolmentPaymentRow[] | null> {
  if (!permissionFor(viewer, "payment", "read").allowed) return null;
  const sql = db();
  // §6 ²: sales reads money only on deals they own. An enrolment with no deal
  // has no owner to check, so it stays out of their reach.
  if (viewer.role === "sales") {
    const [owned] = dealId
      ? await sql`
          SELECT 1 FROM deal
          WHERE id = ${dealId} AND owner_user_id = ${viewer.id}`
      : [];
    // null, not []: an empty list would read as "no payment" on the screen
    // and in the confirm dialog, when the viewer simply may not see it.
    if (!owned) return null;
  }
  const rows = await sql`
    SELECT id, method, amount_myr, status, paid_at, reference_no,
           proof_file_key IS NOT NULL AS has_proof, receipt_url
    FROM payment WHERE enrolment_id = ${enrolmentId}
    ORDER BY created_at DESC`;
  const payments = rows.map((x) => ({
    id: x.id as string,
    method: x.method as string,
    // §4: money as a decimal string, never a float.
    amountMyr: String(x.amount_myr),
    status: x.status as string,
    paidAt: iso(x.paid_at),
    referenceNo: x.reference_no as string | null,
    // §14: the key itself never leaves the server — the proof route mints a
    // short-lived signed URL per click and audits it.
    hasProof: x.has_proof as boolean,
    receiptUrl: (x.receipt_url as string | null) ?? null,
  }));
  // §6: every view of a payment record is audit-logged, as §9.2 does.
  for (const payment of payments)
    await writeAudit({
      userId: viewer.id,
      action: "view",
      entity: "payment",
      entityId: payment.id,
      before: null,
      after: null,
    });
  return payments;
}

function iso(value: unknown): string | null {
  return value === null || value === undefined
    ? null
    : new Date(value as string).toISOString();
}

// Every §9.11 write ends in one of these, turned into a §7 status code by
// `enrolmentWriteResponse`, so the four routes cannot word the same refusal
// differently (design 8).
export type EnrolmentWriteResult =
  | { kind: "ok"; id: string; version: number }
  | { kind: "created"; id: string; version: number }
  | {
      kind: "transferred";
      id: string;
      version: number;
      newEnrolmentId: string;
      toClassCode: string;
    }
  | { kind: "forbidden" }
  | { kind: "not_found" }
  | { kind: "stale" }
  // §12.4: the move is not on the diagram. `allowed` is what is, so the
  // message can say where this enrolment may go instead.
  | { kind: "illegal_transition"; from: string; to: string; allowed: string[] }
  // §12.1: the class is full. The database has the last word (migration 006);
  // this is the friendly version of its refusal.
  | { kind: "no_seats"; classCode: string }
  // §5 unique index: the person already holds a live enrolment in that class.
  | { kind: "duplicate"; classCode: string; enrolmentId: string | null }
  // §9.6: the class runs a different course than the deal is for. Linking
  // them anyway would book the money against the wrong course.
  | { kind: "deal_course_mismatch" }
  // §12.4: transfer is offered on a confirmed enrolment only.
  | { kind: "not_transferable"; status: string }
  | { kind: "same_class" }
  | { kind: "class_cancelled" }
  // Booked by: not a live person, or the student themselves.
  | { kind: "bad_booker"; reason: "missing" | "self" }
  // The payment webhook finds a two-person ticket's second seat by its booker.
  | { kind: "booker_locked" };

// §12.1: which statuses occupy a seat. A reservation whose hold has run out is
// one of these by status but holds nothing, so moving it on is a fresh claim —
// which is why the count below comes from the database, not from this list.
export function holdsSeat(status: string): boolean {
  return SEAT_STATUSES.includes(status);
}

// §12.1: a cancelled or completed class is exempt from the seat guard, so
// history can be imported and corrected. The 006 trigger exempts the same two.
export const SEAT_GUARD_EXEMPT = ["cancelled", "completed"];

// §9.12, §5: a seat in one of these is not live: it holds no place, takes no
// money, and does not count toward the one-live-seat rule.
export const BLOCKED_STATUSES = ["cancelled", "refunded", "transferred"];

// The database's own count (migration 006), read under the class row lock, so
// the friendly message is judged by the number that refuses an oversell.
export async function seatsTaken(classId: string): Promise<number> {
  const [row] = await db()`SELECT class_seats_taken(${classId}) AS taken`;
  return row.taken as number;
}

// Migration 006 raises `no_seats` (SQLSTATE P0001) on any write that oversells
// a published class. Caught outside the transaction, as `merge-service.ts`
// catches `merge_blocked:`, and answered with the same 409 as the friendly
// check (design 3).
export function isNoSeats(e: unknown): boolean {
  return Boolean((e as { message?: string }).message?.includes("no_seats"));
}

// §5 `enrolment_person_class_active_uq`: one live enrolment per person per
// class. A partial unique index, so ON CONFLICT cannot name it without
// repeating its predicate — the violation is caught instead (design 5).
function isDuplicate(e: unknown): boolean {
  const err = e as { code?: string; constraint_name?: string };
  return (
    err.code === "23505" &&
    err.constraint_name === "enrolment_person_class_active_uq"
  );
}

export async function liveEnrolmentId(
  personId: string,
  classId: string,
): Promise<string | null> {
  const [row] = await db()`
    SELECT id FROM enrolment
    WHERE person_id = ${personId} AND class_id = ${classId}
      AND status NOT IN ('cancelled', 'refunded', 'transferred')`;
  return (row?.id as string) ?? null;
}

// §11.3 payment match: a confirmed seat at the class price snapshot (§12.7),
// inside the caller's transaction, which holds the class lock and has checked
// the seat guard. Here, not in lib/payments, which never touches the price
// (O16 boundary, tests/payments-o16-boundary.test.ts).
export async function insertConfirmedSeat(
  personId: string,
  classId: string,
  createdBy: string,
): Promise<string> {
  const [row] = await db()`
    INSERT INTO enrolment (person_id, class_id, status, price_paid_myr,
                           created_by)
    SELECT ${personId}, ${classId}, 'confirmed', price_myr, ${createdBy}
    FROM class WHERE id = ${classId}
    RETURNING id`;
  return row.id as string;
}

async function versionOf(id: string): Promise<number> {
  const [row] = await db()`SELECT version FROM enrolment WHERE id = ${id}`;
  return Number(row.version);
}

async function classCode(classId: string): Promise<string> {
  const [row] = await db()`SELECT code FROM class WHERE id = ${classId}`;
  return (row?.code as string) ?? "";
}

// POST /api/enrolments/:id/status — §9.11, §12.4, §7.1. One transaction under
// the enrolment and class row locks: the status, the audit row and the §11.1
// event move together. Nothing here writes a `class` row — seats and class
// status are the database's (§12.1, §12.11).
export async function changeEnrolmentStatus(
  id: string,
  body: EnrolmentStatusBody,
  ifMatch: number,
  viewer: Viewer,
): Promise<EnrolmentWriteResult> {
  const result = await saveStatusChange(id, body, ifMatch, viewer);
  // After the change is saved: a seat that is now confirmed (or further on)
  // wins the person's open deal (lib/deals/auto-won.ts). Never able to undo
  // or block the change.
  if (result.kind === "ok") {
    await autoWonForEnrolment(id);
    await emailConfirmedSeat(id);
  }
  return result;
}

async function saveStatusChange(
  id: string,
  { toStatus, reason }: EnrolmentStatusBody,
  ifMatch: number,
  viewer: Viewer,
): Promise<EnrolmentWriteResult> {
  if (!canWriteEnrolment(viewer)) return { kind: "forbidden" };
  if (!isUuid(id)) return { kind: "not_found" };
  try {
    return await withTransaction(async (): Promise<EnrolmentWriteResult> => {
      const sql = db();
      const [before] = await sql`
        SELECT e.*, p.preferred_language AS person_language
        FROM enrolment e JOIN person p ON p.id = e.person_id
        WHERE e.id = ${id} FOR UPDATE OF e`;
      if (!before) return { kind: "not_found" };
      if (Number(before.version) !== ifMatch) return { kind: "stale" };

      const from = before.status as string;
      // §12.4 decides, not the screen: the same table the control read.
      if (!canChangeTo(from, toStatus))
        return {
          kind: "illegal_transition",
          from,
          to: toStatus,
          allowed: statusMoves(from),
        };

      const [cls] = await sql`
        SELECT id, code, status, capacity FROM class
        WHERE id = ${before.class_id} FOR UPDATE`;
      // A move that starts holding a seat claims one; moving between two
      // seat-holding statuses (confirmed → onboarded) never does (§12.1).
      if (
        holdsSeat(toStatus) &&
        !holdsSeat(from) &&
        !SEAT_GUARD_EXEMPT.includes(cls.status as string) &&
        (await seatsTaken(cls.id as string)) >= (cls.capacity as number)
      )
        return { kind: "no_seats", classCode: cls.code as string };

      const [updated] = await sql`
        UPDATE enrolment SET
          status = ${toStatus},
          cancelled_reason = ${
            toStatus === "cancelled"
              ? (reason ?? null)
              : (before.cancelled_reason as string | null)
          },
          -- §5 refuses a completed row with no date, so it is set here rather
          -- than left to whoever moves the status.
          completed_at = ${
            toStatus === "completed"
              ? new Date()
              : (before.completed_at as Date | null)
          }
        WHERE id = ${id} AND version = ${ifMatch}
        RETURNING id, version`;
      if (!updated) return { kind: "stale" };

      // §11.1: only these two moves raise an event, and each goes to the
      // outbox in the same transaction as the status it describes.
      if (toStatus === "confirmed")
        await sql`
          INSERT INTO event_outbox (type, aggregate_type, aggregate_id, payload,
                                    created_by)
          VALUES ('EnrolmentConfirmed', 'enrolment', ${id},
                  ${sql.json({
                    enrolmentId: id,
                    personId: before.person_id as string,
                    classId: before.class_id as string,
                    language: before.person_language as string,
                  })},
                  ${viewer.id})`;
      if (toStatus === "cancelled")
        await sql`
          INSERT INTO event_outbox (type, aggregate_type, aggregate_id, payload,
                                    created_by)
          VALUES ('EnrolmentCancelled', 'enrolment', ${id},
                  ${sql.json({ enrolmentId: id, reason: reason ?? null })},
                  ${viewer.id})`;

      await writeAudit({
        userId: viewer.id,
        action: "update",
        entity: "enrolment",
        entityId: id,
        before: { status: from },
        after: { status: toStatus, ...(reason ? { reason } : {}) },
      });
      return { kind: "ok", id, version: Number(updated.version) };
    });
  } catch (e) {
    // The trigger had the last word: same 409 as the check above (design 3).
    if (isNoSeats(e)) {
      const [row] = await db()`
        SELECT c.code FROM enrolment e JOIN class c ON c.id = e.class_id
        WHERE e.id = ${id}`;
      return { kind: "no_seats", classCode: (row?.code as string) ?? "" };
    }
    throw e;
  }
}

// What the sign-up sheet says about the money (22 Dec 2026). Not a payment:
// no payment row, no event, no revenue. Shown on the enrolment page only
// while there is no real payment.
export async function setSheetPayment(
  id: string,
  sheetPayment: SheetPayment | null,
  ifMatch: number,
  viewer: Viewer,
): Promise<EnrolmentWriteResult> {
  if (!canWriteEnrolment(viewer)) return { kind: "forbidden" };
  if (!isUuid(id)) return { kind: "not_found" };
  return withTransaction(async (): Promise<EnrolmentWriteResult> => {
    const sql = db();
    const [before] = await sql`
      SELECT version, sheet_payment FROM enrolment
      WHERE id = ${id} FOR UPDATE`;
    if (!before) return { kind: "not_found" };
    if (Number(before.version) !== ifMatch) return { kind: "stale" };
    const [updated] = await sql`
      UPDATE enrolment SET sheet_payment = ${sheetPayment}
      WHERE id = ${id} AND version = ${ifMatch}
      RETURNING version`;
    if (!updated) return { kind: "stale" };
    await writeAudit({
      userId: viewer.id,
      action: "update",
      entity: "enrolment",
      entityId: id,
      before: { sheetPayment: (before.sheet_payment as string | null) ?? null },
      after: { sheetPayment },
    });
    return { kind: "ok", id, version: Number(updated.version) };
  });
}

// Staff remark on a sign-up (22 Dec 2026, migration 038). Free text, 500
// characters at most; empty clears it. Nothing reads it to decide anything.
export async function setRemark(
  id: string,
  remark: string | null,
  ifMatch: number,
  viewer: Viewer,
): Promise<EnrolmentWriteResult> {
  if (!canWriteEnrolment(viewer)) return { kind: "forbidden" };
  if (!isUuid(id)) return { kind: "not_found" };
  const next = remark === null || remark.trim() === "" ? null : remark.trim();
  return withTransaction(async (): Promise<EnrolmentWriteResult> => {
    const sql = db();
    const [before] = await sql`
      SELECT version, remark FROM enrolment WHERE id = ${id} FOR UPDATE`;
    if (!before) return { kind: "not_found" };
    if (Number(before.version) !== ifMatch) return { kind: "stale" };
    const [updated] = await sql`
      UPDATE enrolment SET remark = ${next}
      WHERE id = ${id} AND version = ${ifMatch}
      RETURNING version`;
    if (!updated) return { kind: "stale" };
    await writeAudit({
      userId: viewer.id,
      action: "update",
      entity: "enrolment",
      entityId: id,
      before: { remark: (before.remark as string | null) ?? null },
      after: { remark: next },
    });
    return { kind: "ok", id, version: Number(updated.version) };
  });
}

// Price paid edit, for special discounts (18 Dec 2026). Overrides the §12.7
// "snapshot at purchase" rule on purpose; the audit row keeps the old price,
// the new one and why. Nothing else reads the price to decide anything: the
// payment rule doesn't (O16 not built), reports use payments, and the LMS is
// never sent it.
export async function setPricePaid(
  id: string,
  body: EnrolmentPriceBody,
  ifMatch: number,
  viewer: Viewer,
): Promise<EnrolmentWriteResult> {
  if (!canEditEnrolmentPrice(viewer)) return { kind: "forbidden" };
  if (!isUuid(id)) return { kind: "not_found" };
  return withTransaction(async (): Promise<EnrolmentWriteResult> => {
    const sql = db();
    const [before] = await sql`
      SELECT version, price_paid_myr::text AS price FROM enrolment
      WHERE id = ${id} FOR UPDATE`;
    if (!before) return { kind: "not_found" };
    if (Number(before.version) !== ifMatch) return { kind: "stale" };
    const [updated] = await sql`
      UPDATE enrolment SET price_paid_myr = ${body.pricePaidMyr}
      WHERE id = ${id} AND version = ${ifMatch}
      RETURNING version, price_paid_myr::text AS price`;
    if (!updated) return { kind: "stale" };
    await writeAudit({
      userId: viewer.id,
      action: "update",
      entity: "enrolment",
      entityId: id,
      before: { pricePaidMyr: before.price as string | null },
      after: { pricePaidMyr: updated.price as string, reason: body.reason },
    });
    return { kind: "ok", id, version: Number(updated.version) };
  });
}

// Who booked the seat, e.g. the HR officer. A held, unpaid seat that already
// has a booker keeps it: it may be the second seat of a two-person ticket, and
// the payment webhook only confirms it while the buyer is its booker.
async function setBooker(
  id: string,
  bookerPersonId: string | null,
  ifMatch: number,
  viewer: Viewer,
): Promise<EnrolmentWriteResult> {
  if (!canWriteEnrolment(viewer)) return { kind: "forbidden" };
  const sql = db();
  const [before] = await sql`
    SELECT version, status, person_id, booker_person_id FROM enrolment
    WHERE id = ${id} FOR UPDATE`;
  if (!before) return { kind: "not_found" };
  if (Number(before.version) !== ifMatch) return { kind: "stale" };
  if (before.status === "reserved" && before.booker_person_id)
    return { kind: "booker_locked" };
  if (bookerPersonId === before.person_id)
    return { kind: "bad_booker", reason: "self" };
  if (bookerPersonId) {
    const [person] = await sql`
      SELECT 1 FROM person WHERE id = ${bookerPersonId}
        AND deleted_at IS NULL AND merged_into_id IS NULL`;
    if (!person) return { kind: "bad_booker", reason: "missing" };
  }
  const [updated] = await sql`
    UPDATE enrolment SET booker_person_id = ${bookerPersonId}
    WHERE id = ${id} RETURNING version`;
  await writeAudit({
    userId: viewer.id,
    action: "update",
    entity: "enrolment",
    entityId: id,
    before: { bookerPersonId: before.booker_person_id as string | null },
    after: { bookerPersonId },
  });
  return { kind: "ok", id, version: Number(updated.version) };
}

class Refused extends Error {
  result: EnrolmentWriteResult;
  constructor(result: EnrolmentWriteResult) {
    super(result.kind);
    this.result = result;
  }
}

// PATCH /api/enrolments/:id — the Edit dialog. Each part keeps its own rule
// about who may write it; one refusal undoes the others.
export async function updateEnrolmentDetails(
  id: string,
  body: EnrolmentDetailsBody,
  ifMatch: number,
  viewer: Viewer,
): Promise<EnrolmentWriteResult> {
  requirePermission(viewer, "enrolment", "read");
  if (!isUuid(id)) return { kind: "not_found" };
  let version = ifMatch;
  const apply = (result: EnrolmentWriteResult) => {
    if (result.kind !== "ok") throw new Refused(result);
    version = result.version;
  };
  try {
    return await withTransaction(async (): Promise<EnrolmentWriteResult> => {
      const [row] = await db()`
        SELECT person_id FROM enrolment WHERE id = ${id}`;
      if (!row) return { kind: "not_found" };
      if (body.bookerPersonId !== undefined)
        apply(await setBooker(id, body.bookerPersonId, version, viewer));
      if (body.price)
        apply(await setPricePaid(id, body.price, version, viewer));
      if (body.remark !== undefined)
        apply(await setRemark(id, body.remark, version, viewer));
      if (body.ic) {
        const saved = await updatePerson(
          row.person_id as string,
          { icNumber: body.ic.icNumber },
          body.ic.personVersion,
          viewer,
        );
        if (saved.kind !== "updated")
          throw new Refused({
            kind:
              saved.kind === "forbidden" || saved.kind === "not_found"
                ? saved.kind
                : "stale",
          });
      }
      return { kind: "ok", id, version };
    });
  } catch (e) {
    if (e instanceof Refused) return e.result;
    throw e;
  }
}

// §9.6: the deal's Class row reports where its student actually sits, so it
// follows the enrolment that carries the deal — set when one is created from
// the deal, moved when that enrolment transfers. Writing it here rather than
// leaving it to a hand edit keeps the two from disagreeing; the row is
// read-only on the 9.6 screen for the same reason. The 005 trigger bumps the
// deal's version, so an open deal form can conflict — expected per §7.
async function pointDealAtClass(
  dealId: string,
  classId: string,
  viewer: Viewer,
): Promise<void> {
  const sql = db();
  const [deal] = await sql`
    SELECT class_id FROM deal WHERE id = ${dealId} FOR UPDATE`;
  // Already there, or gone: nothing to write and nothing to audit.
  if (!deal || deal.class_id === classId) return;

  await sql`UPDATE deal SET class_id = ${classId} WHERE id = ${dealId}`;
  await writeAudit({
    userId: viewer.id,
    action: "update",
    entity: "deal",
    entityId: dealId,
    before: { classId: deal.class_id },
    after: { classId, setBy: "enrolment" },
  });
}

// POST /api/enrolments — §9.11, §7.1. The Add control on the §9.10 Roster. One
// transaction under the class row lock: the seat check, the insert and one
// EnrolmentCreated (§11.1). The price comes from the class (or the HRDC deal) on the server —
// nothing in the body can set an amount (§8.3, §12.7) — and a reservation's
// hold is left to the database to fill (§12.1, migration 007).
export async function createEnrolment(
  body: EnrolmentCreate,
  viewer: Viewer,
): Promise<EnrolmentWriteResult> {
  const result = await saveEnrolment(body, viewer);
  if (result.kind === "created") await emailConfirmedSeat(result.id);
  return result;
}

async function saveEnrolment(
  body: EnrolmentCreate,
  viewer: Viewer,
): Promise<EnrolmentWriteResult> {
  if (!canWriteEnrolment(viewer)) return { kind: "forbidden" };
  try {
    return await withTransaction(async (): Promise<EnrolmentWriteResult> => {
      const sql = db();
      const [cls] = await sql`
        SELECT id, code, status, capacity, price_myr FROM class
        WHERE id = ${body.classId} FOR UPDATE`;
      if (!cls) return { kind: "not_found" };
      const [person] = await sql`
        SELECT id FROM person
        WHERE id = ${body.personId} AND deleted_at IS NULL
          AND merged_into_id IS NULL`;
      if (!person) return { kind: "not_found" };

      // §9.6: an enrolment created from a deal carries it, so the deal's
      // Enrolments panel and its class both fill. Checked rather than
      // trusted: the deal has to be live and about this person (an
      // HRDC deal takes any of the company's staff), and a class running a
      // different course than the deal would silently mis-link revenue to the
      // wrong course.
      let priceMyr = cls.price_myr as string | null;
      let fundingType: string | null = null;
      if (body.dealId) {
        const [deal] = await sql`
          SELECT d.id, d.course_id, c.course_id AS class_course_id,
                 d.pipeline = 'corporate' AND d.funding_type = 'hrdc' AS hrdc,
                 CASE WHEN d.funding_type = 'hrdc' AND d.headcount > 0
                      THEN round(d.amount_myr / d.headcount, 2) END AS hrdc_each
          FROM deal d, class c
          WHERE d.id = ${body.dealId} AND c.id = ${body.classId}
            AND d.deleted_at IS NULL
            -- An HRDC deal seats the company's staff, not only its contact.
            AND (d.person_id = ${body.personId} OR d.pipeline = 'corporate')`;
        if (!deal) return { kind: "not_found" };
        if (deal.course_id && deal.course_id !== deal.class_course_id)
          return { kind: "deal_course_mismatch" };
        // HRD Corp is charged the deal's fee per person, not the class price.
        priceMyr = (deal.hrdc_each as string | null) ?? priceMyr;
        if (deal.hrdc && body.payerType === "company") fundingType = "hrdc";

        // The company's seat may be older than its HRDC deal (the sign-up
        // sheet's are): the deal takes that seat over, as it stands. Before
        // the seat check, because no new seat is needed.
        const [linked] = await sql`
          UPDATE enrolment e SET deal_id = ${body.dealId},
            funding_type = coalesce(e.funding_type,
              CASE WHEN d.funding_type = 'hrdc' THEN 'hrdc' END)
          FROM deal d
          WHERE d.id = ${body.dealId} AND d.pipeline = 'corporate'
            AND e.person_id = ${body.personId} AND e.class_id = ${body.classId}
            AND e.deal_id IS NULL AND e.payer_type = 'company'
            AND e.status NOT IN ('cancelled', 'refunded', 'transferred')
          RETURNING e.id`;
        if (linked) {
          await pointDealAtClass(body.dealId, body.classId, viewer);
          await linkParticipants(body.dealId, viewer.id);
          await writeAudit({
            userId: viewer.id,
            action: "update",
            entity: "enrolment",
            entityId: linked.id as string,
            before: { deal_id: null },
            after: { deal_id: body.dealId },
          });
          await confirmHrdcSeats(body.dealId, viewer.id);
          return {
            kind: "created",
            id: linked.id as string,
            version: await versionOf(linked.id as string),
          };
        }
      }

      if (
        !SEAT_GUARD_EXEMPT.includes(cls.status as string) &&
        (await seatsTaken(body.classId)) >= (cls.capacity as number)
      )
        return { kind: "no_seats", classCode: cls.code as string };

      // §5: one live enrolment per person per class, checked under the lock so
      // the message can name the enrolment that already exists (design 5).
      const existing = await liveEnrolmentId(body.personId, body.classId);
      if (existing)
        return {
          kind: "duplicate",
          classCode: cls.code as string,
          enrolmentId: existing,
        };

      const [created] = await sql`
        INSERT INTO enrolment (person_id, class_id, deal_id, booker_person_id,
                               status, payer_type, price_paid_myr, funding_type,
                               created_by)
        VALUES (${body.personId}, ${body.classId}, ${body.dealId ?? null},
                ${body.bookerPersonId ?? null}, ${body.status},
                ${body.payerType}, ${priceMyr}, ${fundingType}, ${viewer.id})
        RETURNING id, version`;

      if (body.dealId) {
        await pointDealAtClass(body.dealId, body.classId, viewer);
        await linkParticipants(body.dealId, viewer.id);
      }

      await sql`
        INSERT INTO event_outbox (type, aggregate_type, aggregate_id, payload,
                                  created_by)
        VALUES ('EnrolmentCreated', 'enrolment', ${created.id},
                ${sql.json({
                  enrolmentId: created.id as string,
                  personId: body.personId,
                  classId: body.classId,
                  status: body.status,
                })},
                ${viewer.id})`;

      await writeAudit({
        userId: viewer.id,
        action: "create",
        entity: "enrolment",
        entityId: created.id as string,
        before: null,
        after: {
          person_id: body.personId,
          class_id: body.classId,
          status: body.status,
          payer_type: body.payerType,
        },
      });
      // Added after the grant was approved.
      if (body.dealId) await confirmHrdcSeats(body.dealId, viewer.id);
      return {
        kind: "created",
        id: created.id as string,
        version: await versionOf(created.id as string),
      };
    });
  } catch (e) {
    if (isNoSeats(e))
      return { kind: "no_seats", classCode: await classCode(body.classId) };
    if (isDuplicate(e))
      return {
        kind: "duplicate",
        classCode: await classCode(body.classId),
        enrolmentId: await liveEnrolmentId(body.personId, body.classId),
      };
    throw e;
  }
}

// POST /api/enrolments/:id/transfer — §9.11, §7.1, §12.4. One transaction: the
// new enrolment on the target class, the source row marked `transferred` and
// pointed at it, the audit row and one EnrolmentTransferred (§11.1). Payments
// stay where they were recorded (design 4, proposal open question 1), and the
// price moves as the §12.7 snapshot rather than being read again.
export async function transferEnrolment(
  id: string,
  body: EnrolmentTransferBody,
  ifMatch: number,
  viewer: Viewer,
): Promise<EnrolmentWriteResult> {
  const result = await saveTransfer(id, body, ifMatch, viewer);
  // Part 1 for the new class.
  if (result.kind === "transferred")
    await emailConfirmedSeat(result.newEnrolmentId);
  return result;
}

async function saveTransfer(
  id: string,
  { toClassId }: EnrolmentTransferBody,
  ifMatch: number,
  viewer: Viewer,
): Promise<EnrolmentWriteResult> {
  if (!canWriteEnrolment(viewer)) return { kind: "forbidden" };
  if (!isUuid(id)) return { kind: "not_found" };
  try {
    return await withTransaction(async (): Promise<EnrolmentWriteResult> => {
      const sql = db();
      // Lock order: the source enrolment, then the target class. Fixed, so two
      // transfers crossing between the same classes cannot deadlock (design 4).
      const [before] = await sql`
        SELECT * FROM enrolment WHERE id = ${id} FOR UPDATE`;
      if (!before) return { kind: "not_found" };
      if (Number(before.version) !== ifMatch) return { kind: "stale" };
      if (!canTransfer(before.status as string))
        return { kind: "not_transferable", status: before.status as string };
      if (before.class_id === toClassId) return { kind: "same_class" };

      const [target] = await sql`
        SELECT id, code, status, capacity FROM class WHERE id = ${toClassId}
        FOR UPDATE`;
      if (!target) return { kind: "not_found" };
      // The seat guard below exempts a cancelled class, so refuse it here.
      if (target.status === "cancelled") return { kind: "class_cancelled" };
      if (
        !SEAT_GUARD_EXEMPT.includes(target.status as string) &&
        (await seatsTaken(toClassId)) >= (target.capacity as number)
      )
        return { kind: "no_seats", classCode: target.code as string };

      // §5: one live enrolment per person per class. Checked here, under the
      // target's row lock, rather than left to the unique index: a violation
      // aborts the transaction, which costs the friendly message its queries.
      // The index still guards the race — the catch below answers that.
      const existing = await liveEnrolmentId(
        before.person_id as string,
        toClassId,
      );
      if (existing)
        return {
          kind: "duplicate",
          classCode: target.code as string,
          enrolmentId: existing,
        };

      const [created] = await sql`
        INSERT INTO enrolment (person_id, class_id, deal_id, booker_person_id,
                               status, payer_type, price_paid_myr, funding_type,
                               created_by)
        VALUES (${before.person_id}, ${toClassId}, ${before.deal_id},
                ${before.booker_person_id}, 'confirmed', ${before.payer_type},
                ${before.price_paid_myr}, ${before.funding_type}, ${viewer.id})
        RETURNING id`;

      if (before.deal_id)
        await pointDealAtClass(before.deal_id as string, toClassId, viewer);

      // §5 CHECK: a `transferred` row must name where it went, so both land in
      // the one statement.
      const [updated] = await sql`
        UPDATE enrolment
        SET status = 'transferred', transferred_to_enrolment_id = ${created.id}
        WHERE id = ${id} AND version = ${ifMatch}
        RETURNING id, version`;
      if (!updated) return { kind: "stale" };

      await sql`
        INSERT INTO event_outbox (type, aggregate_type, aggregate_id, payload,
                                  created_by)
        VALUES ('EnrolmentTransferred', 'enrolment', ${id},
                ${sql.json({
                  enrolmentId: id,
                  fromClassId: before.class_id as string,
                  toClassId,
                  newEnrolmentId: created.id as string,
                })},
                ${viewer.id})`;

      await writeAudit({
        userId: viewer.id,
        action: "update",
        entity: "enrolment",
        entityId: id,
        before: { status: before.status, class_id: before.class_id },
        after: {
          status: "transferred",
          class_id: toClassId,
          transferred_to_enrolment_id: created.id,
        },
      });
      return {
        kind: "transferred",
        id,
        version: Number(updated.version),
        newEnrolmentId: created.id as string,
        toClassCode: target.code as string,
      };
    });
  } catch (e) {
    if (isNoSeats(e))
      return { kind: "no_seats", classCode: await classCode(toClassId) };
    // §5: the person already holds a live enrolment in the target class.
    if (isDuplicate(e)) {
      const [row] = await db()`
        SELECT person_id FROM enrolment WHERE id = ${id}`;
      return {
        kind: "duplicate",
        classCode: await classCode(toClassId),
        enrolmentId: row
          ? await liveEnrolmentId(row.person_id as string, toClassId)
          : null,
      };
    }
    throw e;
  }
}
