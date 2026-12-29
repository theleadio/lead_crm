import type { Row, Sql, TransactionSql } from "postgres";
import { CANCELLABLE_STATUSES } from "../classes/seats.ts";
import { CLASS_HOURS, HOME_VENUE, ROOM_SEATS } from "../classes/types.ts";
import { pickClass } from "./salesprocess-enrolments.ts";

// An LMS date column (read as a Date at UTC midnight) as YYYY-MM-DD.
export const lmsDay = (d: Date) => d.toISOString().slice(0, 10);

// The LMS writes "cn" for Chinese; the CRM's class.language is "zh".
export const lmsLanguage = (v: unknown): "en" | "zh" =>
  v === "cn" || v === "zh" ? "zh" : "en";

// The CRM class row for an LMS cohort `k` (a row of the LMS cohorts table),
// as inserted. Shared by the nightly sync and the class.created notice
// (lib/sales/lms/receive.ts), so both make the same class. Venue, capacity
// and mode are not in the LMS: online if the slug says so, else in_person at
// the usual venue, or TBC when the slug names Penang or JB. Capacity: ROOM_SEATS for a class still to
// run, the seats taken for one already run (min 1 either way).
export function lmsClassRow(
  k: Row,
  o: {
    id: string;
    code: string;
    seats: number; // LMS seats on the cohort, 1 when none
    completed: boolean;
    status: string | null; // syncClassStatus(); null = "open"
  },
): Record<string, unknown> {
  const online = /online/i.test(k.slug);
  const away = /(^|-)(jb|johor|penang|pg)(-|$)/i.test(k.slug);
  return {
    id: o.id,
    course_id: k.course_id,
    code: o.code,
    start_date: lmsDay(k.start_date),
    end_date: lmsDay(k.end_date),
    // Not in the LMS either. A free class is often an evening event.
    start_time: k.price_cents ? CLASS_HOURS.start : null,
    end_time: k.price_cents ? CLASS_HOURS.end : null,
    language: lmsLanguage(k.language),
    mode: online ? "online" : "in_person",
    venue_name: online ? null : away ? "TBC" : HOME_VENUE.name,
    venue_address: online ? null : away ? "TBC" : HOME_VENUE.address,
    city: online ? null : away ? "TBC" : HOME_VENUE.city,
    online_url: online ? (k.board_url ?? "https://thelead.io") : null,
    capacity: Math.max(o.seats, o.completed ? 1 : ROOM_SEATS),
    // 0 is "no price", not RM 0 (as for seats).
    price_myr: k.price_cents ? k.price_cents / 100 : null,
    status: o.status ?? "open", // used on insert only; never in the update list
    notes: online
      ? "Imported from LMS."
      : away
        ? "Imported from LMS. Venue still TBC."
        : "Imported from LMS with the usual venue. Change it if the class is in Penang or JB.",
  };
}

export type Cohort = {
  id: string;
  slug: string;
  course_id: string;
  start_date: string;
  language: "en" | "zh";
};
export type ImportClass = {
  id: string;
  code: string;
  course_id: string;
  start_date: string;
  language: "en" | "zh";
  status: string;
  // The SalesProcess import guesses "en" when an order names no language, so
  // its classes match a cohort of either language; a class made by hand
  // (false) must match the language. Unset counts as a guess.
  guessed_language?: boolean;
};

const INACTIVE = ["cancelled", "refunded", "transferred"];

// cohort → CRM class id: the class that saved this cohort's LMS id (029), else
// its own id if the CRM has it, else the CRM-made class it adopted on an
// earlier run (code = slug), else the one CRM-made class of that course and
// start date, else its own id (a new class). "importClasses" is every class the
// CRM made, by the SalesProcess import or by hand (Shawn, 17 Nov 2026).
export function classIdForCohort(
  cohort: Cohort,
  crmIds: Set<string>,
  importClasses: ImportClass[],
  cohorts: Cohort[],
  warnings: string[],
  linked: ReadonlyMap<string, string> = new Map(), // LMS cohort id → CRM class id
): string {
  const saved = linked.get(cohort.id);
  if (saved) return saved;
  if (crmIds.has(cohort.id)) return cohort.id;
  const sameCourse = importClasses.filter(
    (c) => c.course_id === cohort.course_id,
  );
  // The upsert writes code = slug, so this still finds the class after the LMS moves the date.
  const adopted = sameCourse.find((c) => c.code === cohort.slug);
  if (adopted) return adopted.id;
  const twins = cohorts.filter(
    (k) =>
      k.id !== cohort.id &&
      k.course_id === cohort.course_id &&
      k.start_date === cohort.start_date,
  );
  // Two cohorts must never adopt one class: skip classes another cohort holds by code
  // or by a saved LMS id, and with a twin cohort on the date, only the same language adopts.
  const held = new Set(cohorts.map((k) => k.slug));
  const linkedElsewhere = new Set(
    [...linked].filter(([k]) => k !== cohort.id).map(([, id]) => id),
  );
  const onDate = sameCourse.filter(
    (c) =>
      c.start_date === cohort.start_date &&
      !held.has(c.code) &&
      !linkedElsewhere.has(c.id) &&
      (c.guessed_language !== false || c.language === cohort.language),
  );
  const candidates = twins.length
    ? onDate.filter((c) => c.language === cohort.language)
    : onDate;
  const found =
    twins.some((k) => k.language === cohort.language) && candidates.length
      ? "ambiguous"
      : pickClass(candidates, cohort.language);
  if (found === "ambiguous") {
    warnings.push(
      `cohort ${cohort.slug}: CRM classes ${candidates.map((c) => c.code).join(", ")} all match, none adopted`,
    );
    return cohort.id;
  }
  return found ?? cohort.id;
}

// Cohorts mapped to an import class staff cancelled: the sync leaves the class
// and its seats alone, and still maps them so no clashing class is inserted.
export function cohortsOnCancelledClass(
  classOf: Map<string, string>,
  importClasses: ImportClass[],
): Map<string, ImportClass> {
  const cancelled = new Map(
    importClasses.filter((c) => c.status === "cancelled").map((c) => [c.id, c]),
  );
  return new Map(
    [...classOf]
      .filter(([, id]) => cancelled.has(id))
      .map(([k, id]) => [k, cancelled.get(id)!]),
  );
}

// LMS seat id → the CRM person who booked it, for a student who signed in with
// another email. The LMS then drops the booked seat and makes a new account and
// seat, keeping the booking email in enrolled_email; matched on the account's
// email alone, the paid CRM seat looked removed (four students, 29 Dec 2026).
// Left out when the booking email also has its own seat in that class, or is on
// two seats there: then one person booked for others.
export function bookedPersonBySeat(
  enrols: readonly Row[],
  people: readonly Row[],
  personByEmail: ReadonlyMap<string, string>, // lower-case email → CRM person id
): Map<string, string> {
  const norm = (v: unknown) =>
    typeof v === "string" ? v.trim().toLowerCase() : "";
  const emailOf = new Map(people.map((p) => [p.id, norm(p.email)]));
  const uses = new Map<string, number>();
  for (const e of enrols)
    for (const email of new Set([
      emailOf.get(e.participant_id) ?? "",
      norm(e.enrolled_email),
    ])) {
      const key = `${email}|${e.cohort_id}`;
      uses.set(key, (uses.get(key) ?? 0) + 1);
    }
  const booked = new Map<string, string>();
  for (const e of enrols) {
    const email = norm(e.enrolled_email);
    const person = personByEmail.get(email);
    if (
      person &&
      email !== emailOf.get(e.participant_id) &&
      uses.get(`${email}|${e.cohort_id}`) === 1
    )
      booked.set(e.id, person);
  }
  return booked;
}

export type ImportSeat = {
  id: string;
  person_id: string;
  class_id: string;
  status: string;
};

// CRM seats an LMS enrollment can adopt: the SalesProcess import's (refunded
// ones included, so a refund is not undone), plus any active seat staff added
// by hand. Until the CRM→LMS handoff is on, Ops add that student in the LMS
// under a new id; adopting keeps one seat instead of a nightly clash warning.
// shortcut: hand seats only matter until the handoff sends CRM ids; drop the OR then.
export async function seatsToAdopt(
  tx: Sql | TransactionSql,
  importIds: string[],
  lmsIds: string[],
): Promise<ImportSeat[]> {
  return tx<ImportSeat[]>`
    SELECT id, person_id, class_id, status FROM enrolment
    WHERE id = ANY(${importIds})
       OR (status <> ALL(${INACTIVE}) AND id <> ALL(${lmsIds}))`;
}

// person|class → the import enrolment there; an active one wins over a refunded one.
export function importSeatsByKey(rows: ImportSeat[]): Map<string, ImportSeat> {
  const seats = new Map<string, ImportSeat>();
  for (const r of rows) {
    const key = `${r.person_id}|${r.class_id}`;
    if (!INACTIVE.includes(r.status)) seats.set(key, r);
    else if (r.status === "refunded" && !seats.has(key)) seats.set(key, r);
  }
  return seats;
}

export type Adoption =
  | { action: "skip-refunded" }
  | { action: "same"; id: string }
  | { action: "update"; id: string; status: "completed"; completed_at: Date };

// What an LMS enrollment does to the import seat of its person and class.
// endedOn: the cohort end date once the class has finished, else null.
// matched: import seats already adopted this run.
export function adoptEnrolment(
  seat: ImportSeat,
  endedOn: Date | null,
  matched: ReadonlySet<string>,
): Adoption {
  // A SalesProcess refund wins: the seat does not come back while Ops catches up in the LMS.
  if (seat.status === "refunded") return { action: "skip-refunded" };
  // Only confirmed moves, and only forward; a status staff set stays.
  if (endedOn && seat.status === "confirmed" && !matched.has(seat.id))
    return {
      action: "update",
      id: seat.id,
      status: "completed",
      completed_at: endedOn,
    };
  return { action: "same", id: seat.id };
}

// Import enrolments to cancel: still cancellable (never attended or completed),
// in a class the LMS owns this run that started before today (Kuala Lumpur),
// and not matched to an LMS enrollment this run. Not on the start day itself:
// the 03:00 MYT cron runs before Ops adds that day's attendees to the LMS.
export function cutOverCancels(
  importEnrols: { id: string; class_id: string; status: string }[],
  lmsMappedClassIds: Set<string>,
  matchedIds: Set<string>,
  classStarts: Map<string, string>, // class id → start_date
  today: string,
): string[] {
  return importEnrols
    .filter(
      (e) =>
        CANCELLABLE_STATUSES.includes(e.status) &&
        lmsMappedClassIds.has(e.class_id) &&
        (classStarts.get(e.class_id) ?? today) < today &&
        !matchedIds.has(e.id),
    )
    .map((e) => e.id);
}

export const CUT_OVER_REASON = "Not in the LMS at class start";
// Shown to Ops in the cancel task's notes.
const CUT_OVER_TASK_REASON = `${CUT_OVER_REASON}. Check the LMS for this buyer under another email before refunding.`;

// Each cancelled seat gets an audit_log row (no user: the sync did it) and,
// like every other cancel (§11.1), an EnrolmentCancelled event in the same
// statement. Its handler gives Ops a task per seat: refund, or the buyer is
// in the LMS under another email (then a second person record holds the seat).
// Returns the ids it cancelled; a seat no longer cancellable is skipped.
// Also used for seats gone from the LMS, with GONE_REASON.
export async function cancelCutOver(
  tx: Sql | TransactionSql,
  cut: string[],
  reason = CUT_OVER_REASON,
  taskReason = CUT_OVER_TASK_REASON,
): Promise<string[]> {
  if (!cut.length) return [];
  const rows = await tx`
    WITH old AS (
      SELECT id, status FROM enrolment
      WHERE id = ANY(${cut}) AND status = ANY(${CANCELLABLE_STATUSES}) FOR UPDATE
    ), done AS (
      UPDATE enrolment e SET status = 'cancelled', cancelled_reason = ${reason}
      FROM old WHERE e.id = old.id RETURNING e.id, old.status AS was
    ), raised AS (
      INSERT INTO event_outbox (type, aggregate_type, aggregate_id, payload)
      SELECT 'EnrolmentCancelled', 'enrolment', id,
             jsonb_build_object('enrolmentId', id, 'reason', ${taskReason}::text)
      FROM done
    )
    INSERT INTO audit_log (user_id, action, entity, entity_id, before, after)
    SELECT NULL, 'update', 'enrolment', id, jsonb_build_object('status', was),
           jsonb_build_object('status', 'cancelled', 'reason', ${reason}::text, 'by', 'sync-lms')
    FROM done RETURNING entity_id`;
  return rows.map((r) => r.entity_id as string);
}

// Seats whose class has ended: confirmed becomes completed, dated the class's
// last day, as for a seat first seen after its class. The insert alone missed
// every seat synced before its class ran. Only confirmed moves: a status staff
// or the LMS set stays. One audit row each; returns the ids that moved.
export async function completeSeats(
  tx: Sql | TransactionSql,
  ids: string[],
): Promise<string[]> {
  if (!ids.length) return [];
  const rows = await tx`
    WITH done AS (
      UPDATE enrolment e SET status = 'completed', completed_at = c.end_date::timestamp AT TIME ZONE 'UTC'
      FROM class c
      WHERE c.id = e.class_id AND e.id = ANY(${ids}) AND e.status = 'confirmed'
        AND c.end_date < (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
      RETURNING e.id
    )
    INSERT INTO audit_log (user_id, action, entity, entity_id, before, after)
    SELECT NULL, 'update', 'enrolment', id,
           jsonb_build_object('status', 'confirmed'),
           jsonb_build_object('status', 'completed', 'by', 'sync-lms')
    FROM done RETURNING entity_id`;
  return rows.map((r) => r.entity_id as string);
}

// Attendance (Shawn and Jaman, 29 Dec 2026). The LMS records the Day 1
// check-in in enrollments.checked_in_at. Once a class has ended, and only if
// someone in it checked in, a seat with no check-in is a no-show. Some people
// check in under a second email, so another row of the same name in the class
// counts for them too.
export function attendanceOf(
  enrols: {
    id: string;
    cohort_id: string;
    participant_id: string;
    checked_in_at?: unknown;
  }[],
  nameOf: ReadonlyMap<string, string>,
): { present: string[]; absent: string[] } {
  const keys = (e: (typeof enrols)[number]) => {
    const name = (nameOf.get(e.participant_id) ?? "")
      .trim()
      .replace(/\s+/g, " ")
      .toLowerCase();
    return [
      `${e.cohort_id}|id|${e.participant_id}`,
      ...(name ? [`${e.cohort_id}|name|${name}`] : []),
    ];
  };
  const here = new Set<string>();
  const marked = new Set<string>();
  for (const e of enrols)
    if (e.checked_in_at) {
      marked.add(e.cohort_id);
      for (const k of keys(e)) here.add(k);
    }
  const present: string[] = [];
  const absent: string[] = [];
  for (const e of enrols) {
    if (keys(e).some((k) => here.has(k))) present.push(e.id);
    else if (marked.has(e.cohort_id)) absent.push(e.id);
  }
  return { present, absent };
}

// The first class end date attendance applies to; older seats stay as they are.
export const ABSENT_FROM = "2027-01-01";

// Seats are named by their LMS seat id. A seat someone set to attended is
// left alone. A check-in that turns up later (an admin can tick a person
// present on any day) undoes only a no-show this sync made itself.
export async function markAttendance(
  tx: Sql | TransactionSql,
  { present, absent }: { present: string[]; absent: string[] },
  from: string = ABSENT_FROM,
): Promise<{ absent: string[]; present: string[] }> {
  const gone = absent.length
    ? await tx`
        WITH seat AS (
          SELECT e.id, e.status FROM enrolment e JOIN class c ON c.id = e.class_id
          WHERE e.lms_enrollment_id = ANY(${absent})
            AND e.status IN ('confirmed','onboarded','completed')
            AND c.end_date >= ${from}
            AND c.end_date < (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
            AND NOT EXISTS (SELECT 1 FROM enrolment_status_history h
              WHERE h.enrolment_id = e.id AND h.to_status = 'attended')
          FOR UPDATE OF e
        ), moved AS (
          UPDATE enrolment e SET status = 'no_show', completed_at = NULL
          FROM seat WHERE e.id = seat.id
          RETURNING e.id, seat.status AS was
        )
        INSERT INTO audit_log (user_id, action, entity, entity_id, before, after)
        SELECT NULL, 'update', 'enrolment', id,
               jsonb_build_object('status', was),
               jsonb_build_object('status', 'no_show', 'by', 'sync-lms')
        FROM moved RETURNING entity_id`
    : [];
  const back = present.length
    ? await tx`
        WITH moved AS (
          UPDATE enrolment e SET status = 'completed',
            completed_at = c.end_date::timestamp AT TIME ZONE 'UTC'
          FROM class c
          WHERE c.id = e.class_id AND e.lms_enrollment_id = ANY(${present})
            AND e.status = 'no_show'
            AND EXISTS (SELECT 1 FROM audit_log a WHERE a.entity = 'enrolment'
              AND a.entity_id = e.id AND a.after->>'status' = 'no_show'
              AND a.after->>'by' = 'sync-lms')
          RETURNING e.id
        )
        INSERT INTO audit_log (user_id, action, entity, entity_id, before, after)
        SELECT NULL, 'update', 'enrolment', id,
               jsonb_build_object('status', 'no_show'),
               jsonb_build_object('status', 'completed', 'by', 'sync-lms')
        FROM moved RETURNING entity_id`
    : [];
  return {
    absent: gone.map((r) => r.entity_id as string),
    present: back.map((r) => r.entity_id as string),
  };
}

// Seats the LMS has removed (Jaman's point 9, Shawn's answer 3, 16 Nov 2026).
// Only a seat the LMS confirmed (it has an lms_enrollment_id, 028), still
// cancellable, in a class the LMS still has: a whole cohort gone from the LMS
// is left to staff, like the cut-over. Nothing is cancelled when the LMS read
// has no seats at all, or when more than MAX_GONE_CANCELS would go at once:
// that looks like a bad read, not refunds, so it becomes a warning instead.
export const MAX_GONE_CANCELS = 5;
export const GONE_REASON = "Removed from the LMS";
export const GONE_TASK_REASON = `${GONE_REASON}. Check with Ops whether to refund or move this buyer.`;
export type MarkedSeat = {
  id: string;
  lms_enrollment_id: string;
  class_id: string;
  status: string;
};
export function goneSeatCancels(
  marked: MarkedSeat[],
  lmsSeatIds: ReadonlySet<string>,
  lmsClassIds: ReadonlySet<string>,
  // Seats this run already settled: matched to an LMS seat (perhaps a new one,
  // after Ops re-enrolled the student) or cancelled by the cut-over.
  settled: ReadonlySet<string> = new Set(),
): { cancel: string[]; held: string | null; heldIds: string[] } {
  if (!lmsSeatIds.size)
    return {
      cancel: [],
      held: "the LMS read returned no seats: no seat cancelled",
      heldIds: [],
    };
  const cancel = marked
    .filter(
      (s) =>
        !settled.has(s.id) &&
        CANCELLABLE_STATUSES.includes(s.status) &&
        lmsClassIds.has(s.class_id) &&
        !lmsSeatIds.has(s.lms_enrollment_id),
    )
    .map((s) => s.id);
  if (cancel.length > MAX_GONE_CANCELS)
    return {
      cancel: [],
      held: `${cancel.length} seats are gone from the LMS, more than ${MAX_GONE_CANCELS} at once: none cancelled, check by hand`,
      heldIds: cancel,
    };
  return { cancel, held: null, heldIds: [] };
}

// The status the LMS sync writes on a class, or null to leave it. The CRM owns
// class status (Shawn, 16 Nov 2026): a new class gets open or completed; an
// existing one only moves to completed once it has ended, and only from a
// published status. Draft and cancelled are staff's, and the seat trigger
// (006) keeps open/few_seats/full in step with the seats.
const PUBLISHED = ["open", "few_seats", "full"];
export function syncClassStatus(
  current: string | null,
  ended: boolean,
): string | null {
  if (current === null) return ended ? "completed" : "open";
  return ended && PUBLISHED.includes(current) ? "completed" : null;
}

// An LMS class the CRM does not have, already ended with no students, is a
// mistake in the LMS, not a class that ran. Adding it would also bring back one
// staff deleted from the CRM (two on 18 Dec 2026). An empty class still to come
// is added as usual, so it can be sold.
export const isEmptyPastClass = (
  inCrm: boolean,
  ended: boolean,
  students: number,
): boolean => !inCrm && ended && students === 0;

// Free LMS courses the sync leaves out (Shawn, 20 Nov 2026): every LMS class
// has no price, so the CRM can't tell a free one from a paid one. A free class
// would add its whole bulk import to Weekly and make every attendee a Student.
// Its participants still sync as people (leads); only the course, its classes
// and their seats are skipped. Keyed on the LMS course id (also the CRM course
// id), not the name, so renaming the course in the LMS can't bring it back.
export const SKIPPED_LMS_COURSES: readonly string[] = [
  "69817a25-88f7-40c7-814a-810dda4bdbc2", // Vibe Coding Masterclass
  "2070f6ca-73f1-445d-8586-a7134cbab631", // QR check-in test (24 Dec 2026)
];

// LMS rows as postgres reads them (courses.id, cohorts.course_id, enrollments.cohort_id).
type LmsRead = { courses: Row[]; cohorts: Row[]; enrols: Row[] };
export function withoutSkippedCourses<S extends LmsRead>(
  src: S,
  skip: readonly string[] = SKIPPED_LMS_COURSES,
): S {
  const skipped = new Set(skip);
  const courses = src.courses.filter((c) => !skipped.has(c.id));
  const kept = new Set(courses.map((c) => c.id));
  const cohorts = src.cohorts.filter((k) => kept.has(k.course_id));
  const cohortIds = new Set(cohorts.map((k) => k.id));
  const enrols = src.enrols.filter((e) => cohortIds.has(e.cohort_id));
  return { ...src, courses, cohorts, enrols } as S;
}
