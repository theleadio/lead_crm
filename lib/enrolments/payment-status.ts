import type postgres from "postgres";
import { permissionFor, type Viewer } from "../auth/permissions.ts";
export type { PaymentStatus } from "./payment-status-label.ts";

// Money is read-gated (§6 payment row; sales only on deals they own), and a
// list has no deal to check, so those viewers get no status here.
export function mayReadPaymentStatus(viewer: Viewer): boolean {
  return (
    viewer.role !== "sales" && permissionFor(viewer, "payment", "read").allowed
  );
}

// A seat of the same person, on the same start day, in ANOTHER class (a duplicate copy of the
// class, such as the hidden 14 Dec zh copy of the Penang workshop), where the status already
// sits: a payment, a sheet label or a funding type. Aliases: enrolment `e`, its class `cl`.
export function otherCopySql(sql: postgres.Sql, e = "e", cl = "cl") {
  return sql`EXISTS (
    SELECT 1 FROM enrolment oe JOIN class oc ON oc.id = oe.class_id
    WHERE oe.person_id = ${sql.unsafe(e)}.person_id AND oe.id <> ${sql.unsafe(e)}.id
      AND oc.id <> ${sql.unsafe(cl)}.id AND oc.start_date = ${sql.unsafe(cl)}.start_date
      AND oe.status NOT IN ('cancelled', 'refunded', 'transferred')
      AND (oe.sheet_payment IS NOT NULL
           OR oe.funding_type IN ('hrdc', 'refresher', 'internal', 'guest', 'leaders_club')
           OR EXISTS (SELECT 1 FROM payment op WHERE op.enrolment_id = oe.id
                      AND op.status IN ('succeeded', 'partially_refunded'))))`;
}

// Display only: for a seat with price 0 that the buyer's payment covers, the
// buyer's name (else NULL). Over an `enrolment` aliased as `e`.
export function groupPayerSql(sql: postgres.Sql) {
  return sql`(CASE WHEN e.price_paid_myr = 0 AND ${paymentStatusSql(sql)} = 'covered'
    THEN (SELECT coalesce(nullif(b.full_name, ''), b.phone)
          FROM person b WHERE b.id = e.booker_person_id) END)`;
}

// SQL over an `enrolment` aliased as `e`.
export function paymentStatusSql(sql: postgres.Sql) {
  return sql`CASE
    WHEN EXISTS (SELECT 1 FROM payment pay
                 WHERE pay.enrolment_id = e.id AND pay.status = 'succeeded') THEN 'paid'
    WHEN EXISTS (SELECT 1 FROM payment pay
                 WHERE pay.enrolment_id = e.id AND pay.status = 'pending') THEN 'pending'
    WHEN EXISTS (SELECT 1 FROM payment pay
                 WHERE pay.enrolment_id = e.id AND pay.status LIKE '%refunded%') THEN 'refunded'
    -- a seat made by a transfer: the money stays on the old, Transferred seat
    -- (counted once), so this seat is paid too, not "Not paid yet"
    WHEN EXISTS (SELECT 1 FROM enrolment ts
                 JOIN payment pay ON pay.enrolment_id = ts.id
                 WHERE ts.transferred_to_enrolment_id = e.id
                   AND pay.status IN ('succeeded', 'partially_refunded')) THEN 'paid_earlier'
    WHEN e.booker_person_id IS NOT NULL AND EXISTS (
           SELECT 1 FROM enrolment be
           JOIN payment pay ON pay.enrolment_id = be.id AND pay.status = 'succeeded'
           WHERE (be.person_id = e.booker_person_id
                  -- a company whose contact person is not coming: the payment
                  -- is on another seat of the same order
                  OR (be.booker_person_id = e.booker_person_id
                      AND e.price_paid_myr = 0 AND be.price_paid_myr > 0))
             AND be.class_id = e.class_id AND be.id <> e.id) THEN 'covered'
    WHEN e.sheet_payment IS NOT NULL THEN 'sheet_' || e.sheet_payment
    WHEN e.funding_type = 'refresher' THEN 'refresher'
    WHEN e.funding_type IN ('internal', 'guest', 'leaders_club') THEN 'free'
    WHEN e.funding_type = 'hrdc' AND EXISTS (
           SELECT 1 FROM deal d WHERE d.id = e.deal_id AND d.pipeline = 'corporate'
             AND d.stage IN ('approved', 'claim', 'won')) THEN 'hrdc_approved'
    WHEN e.funding_type = 'hrdc' THEN 'hrdc'
    WHEN EXISTS (SELECT 1 FROM class cl WHERE cl.id = e.class_id AND cl.price_myr = 0) THEN 'free_class'
    WHEN EXISTS (SELECT 1 FROM class cl WHERE cl.id = e.class_id AND ${otherCopySql(sql, "e", "cl")}) THEN 'other_copy'
    WHEN EXISTS (SELECT 1 FROM class cl WHERE cl.id = e.class_id
                 AND cl.start_date < (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date) THEN 'not_found'
    ELSE 'unpaid' END`;
}
