import {
  permissionFor,
  requirePermission,
  type Viewer,
} from "../auth/permissions.ts";
import { isUuid } from "../people/service.ts";
import { displayName } from "../people/types.ts";
import { lmsLeadersClubEnrollmentIds } from "../lms/read.ts";
import { db } from "../sql.ts";
import {
  mayReadPaymentStatus,
  paymentStatusSql,
  type PaymentStatus,
} from "../enrolments/payment-status.ts";
import { seatTakenSql } from "./seats.ts";
import type { RosterRow } from "./types.ts";

// Who is in one class (spec §9.10 Roster, §5 `enrolment`, §6, §12.1).
// Read-only: adding an enrolment, changing a status and transferring belong
// to §9.11, so nothing here writes. Lives under `lib/classes/` because the
// question is class-shaped; §9.11's own service can absorb it (design 2).

// §6 enrolment row: super_admin, management, sales, support and operations
// read. Marketing and part_time have no access at all, so the tab is not
// rendered for them and this throws if a route ever asks anyway.
export async function listRoster(
  classId: string,
  viewer: Viewer,
): Promise<RosterRow[]> {
  requirePermission(viewer, "enrolment", "read");
  if (!isUuid(classId)) return [];
  const sql = db();
  // Synced CRM enrolments carry the LMS id, so the LMS ids match here. An LMS
  // that cannot be reached leaves LC unknown (null), not "nobody". Started
  // before the CRM read and awaited after, so the two run side by side.
  // Contact is shown only to a viewer who may read people (follow-up of unpaid
  // sign-ups, 22 Dec 2026); the roster otherwise says who, not how to reach.
  const mayContact = permissionFor(viewer, "person", "read").allowed;
  const lcPending = lmsLeadersClubEnrollmentIds().catch(() => null);
  const rows = await sql`
    SELECT e.id, e.person_id, e.status, e.payer_type, e.price_paid_myr,
           e.seat_reserved_until, e.created_at, e.signed_up_at,
           e.remark, e.version, e.funding_type,
           coalesce(dc.legal_name, cur.legal_name) AS company_name,
           p.ic_number, p.email, p.phone AS contact_phone,
           -- The phone is read to stand in for a missing name (§11.2) and is
           -- never reported: displayName() below decides what leaves here.
           p.full_name, p.phone, b.full_name AS booker_full_name, b.phone AS booker_phone,
           ${seatTakenSql(sql)} AS holds_seat,
           -- Newest sign-up of the group payment this seat belongs to (the buyer
           -- and the people they booked), so a group stays together.
           max(coalesce(e.signed_up_at, e.created_at))
             OVER (PARTITION BY coalesce(e.booker_person_id, e.person_id)) AS group_at,
           ${mayReadPaymentStatus(viewer) ? paymentStatusSql(sql) : sql`NULL`} AS payment_status,
           prior.any_track, prior.mastery, prior.certification,
           ARRAY(SELECT x.id FROM enrolment x
                 WHERE x.person_id = e.person_id) AS person_seat_ids
    FROM enrolment e
    JOIN class k ON k.id = e.class_id
    JOIN person p ON p.id = e.person_id
    LEFT JOIN person b ON b.id = e.booker_person_id
    -- The company of the deal that sent them, else the one they work for now.
    LEFT JOIN deal d ON d.id = e.deal_id AND d.deleted_at IS NULL
    LEFT JOIN company dc ON dc.id = d.company_id AND dc.deleted_at IS NULL
    LEFT JOIN LATERAL (
      SELECT co.legal_name
      FROM company_membership m JOIN company co ON co.id = m.company_id
      WHERE m.person_id = p.id AND m.end_date IS NULL AND co.deleted_at IS NULL
      ORDER BY m.created_at LIMIT 1) cur ON true
    -- What the person finished in classes that started before this one.
    CROSS JOIN LATERAL (
      SELECT count(*) > 0 AS any_track,
             bool_or(co.track = 'mastery') IS TRUE AS mastery,
             bool_or(co.track = 'certification') IS TRUE AS certification
      FROM enrolment pe
      JOIN class pk ON pk.id = pe.class_id
      JOIN course co ON co.id = pk.course_id
      WHERE pe.person_id = e.person_id
        AND pe.status IN ('attended', 'completed')
        AND pk.start_date < k.start_date
    ) prior
    WHERE e.class_id = ${classId}
    -- Seat-holders first (§9.10), then newest sign-up on top (30 Dec 2026, Dr
    -- Lau). People of one group payment stay together, the buyer first; ties
    -- break on id so the list is stable.
    ORDER BY (${seatTakenSql(sql)}) DESC, group_at DESC,
             coalesce(e.booker_person_id, e.person_id),
             (e.booker_person_id IS NOT NULL),
             coalesce(e.signed_up_at, e.created_at) DESC, e.id`;

  const lcList = await lcPending;
  const lcIds = lcList === null ? null : new Set(lcList);

  return rows.map((r) => ({
    id: r.id as string,
    personId: r.person_id as string,
    personName: displayName(r.full_name as string, r.phone as string | null),
    companyName: (r.company_name as string | null) ?? null,
    icNumber: r.ic_number as string | null,
    status: r.status as string,
    payerType: r.payer_type as string,
    bookerName:
      r.booker_full_name === null && r.booker_phone === null
        ? null
        : displayName(
            r.booker_full_name as string | null,
            r.booker_phone as string | null,
          ),
    // §4: money as a decimal string, never a float.
    pricePaidMyr: r.price_paid_myr === null ? null : String(r.price_paid_myr),
    seatReservedUntil:
      r.seat_reserved_until === null
        ? null
        : new Date(r.seat_reserved_until as string).toISOString(),
    // The sign-up date when known, else the row's creation: the same date the
    // list is ordered by and the Enrolled column shows (30 Dec 2026).
    createdAt: new Date(
      (r.signed_up_at ?? r.created_at) as string,
    ).toISOString(),
    holdsSeat: r.holds_seat as boolean,
    paymentStatus: r.payment_status as PaymentStatus | null,
    firstTimer: !(r.any_track as boolean),
    priorMastery: r.mastery as boolean,
    priorCertification: r.certification as boolean,
    remark: (r.remark as string | null) ?? null,
    version: Number(r.version),
    fundingType: (r.funding_type as string | null) ?? null,
    email: mayContact ? ((r.email as string | null) ?? null) : null,
    phone: mayContact ? ((r.contact_phone as string | null) ?? null) : null,
    leadersClub:
      lcIds === null
        ? null
        : (r.person_seat_ids as string[]).some((id) => lcIds.has(id)),
  }));
}
