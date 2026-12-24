import { timingSafeEqual } from "node:crypto";
import type { Row } from "postgres";
import {
  classIdForCohort,
  lmsClassRow,
  lmsDay,
  lmsLanguage,
  SKIPPED_LMS_COURSES,
  type Cohort,
  type ImportClass,
} from "../../import/lms-adopt.ts";
import {
  IMPORT_CLASS_NOTE,
  SYNC_LOCK_KEY,
} from "../../import/salesprocess-enrolments.ts";
import { lmsCohortsOfCourse } from "../../lms/read.ts";
import { writeAudit } from "../audit.ts";
import { isUuid } from "../crm/people.ts";
import { canChangeTo } from "../crm/status-rules.ts";
import { db, withTransaction } from "../sql.ts";
import { signLmsBody } from "./send.ts";

// LMS → CRM: attendance and completion (handoff spec §4.6, decided 4 Nov).
// Lives in lead_sales (4 Nov evening; first built as lead_crm PR #47, closed)
// and writes the CRM's enrolment rows directly, through the CRM's copied
// status rules (lib/crm/status-rules.ts).
// The LMS owns attendance and certificates; it tells the CRM, signed the
// same way the CRM signs its own notices (LMS_WEBHOOK_SECRET), and each
// notice moves the enrolment one step through the CRM's own §12.4 rules.
//
//   enrolment.onboarded  confirmed → onboarded
//   enrolment.attended   onboarded → attended
//   enrolment.no_show    onboarded → no_show
//   enrolment.completed  attended  → completed, with completed_at and
//                        certificate_no. On an ONLINE class (self-paced) it
//                        may also come straight from confirmed or onboarded,
//                        since the LMS has no attendance step there.
//   enrolment.progress   data.progressPct 0-100 → enrolment.progress_pct.
//                        Never changes status, never goes down (a late or
//                        repeated notice can't undo newer progress). Lead_crm
//                        migration 034.
//   class.created        data.classId (LMS cohort id), data.courseId: the LMS
//                        made a class (JM, 16 Dec). Links or creates the CRM
//                        class the way scripts/sync-lms.ts does for that one
//                        cohort and saves lms_cohort_id, so seats held for it
//                        go out on the next lms-run. Sent once, no retry: the
//                        03:00 sync stays the fallback, so anything this skips
//                        (ended class, course not in the CRM yet, free course)
//                        is answered "ignored" and left to the sync.
//
// A notice that would skip a step answers 409, so the LMS retries it after
// the earlier one. A repeat of a step already done is a duplicate (200).
// Each LMS messageId is claimed once in integration_event (source 'lms').

export const LMS_SIGNATURE_TOLERANCE_SECONDS = 300;

export function verifyLmsSignature(
  rawBody: string,
  timestampHeader: string | null,
  signatureHeader: string | null,
  secret: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): boolean {
  if (!secret || !timestampHeader || !signatureHeader) return false;
  const ts = Number.parseInt(timestampHeader, 10);
  if (!Number.isFinite(ts) || String(ts) !== timestampHeader.trim())
    return false;
  if (Math.abs(nowSeconds - ts) > LMS_SIGNATURE_TOLERANCE_SECONDS) return false;
  const expected = Buffer.from(signLmsBody(rawBody, secret, ts));
  const given = Buffer.from(signatureHeader.trim());
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export const LMS_INBOUND_TYPES = {
  "enrolment.onboarded": "onboarded",
  "enrolment.attended": "attended",
  "enrolment.no_show": "no_show",
  "enrolment.completed": "completed",
} as const;

export const LMS_PROGRESS_TYPE = "enrolment.progress";
type InboundType = keyof typeof LMS_INBOUND_TYPES;

export type LmsInboundEvent = {
  messageId: string;
  type: string;
  data: Record<string, unknown>;
};

export const LMS_CLASS_CREATED_TYPE = "class.created";

export type LmsInboundResult =
  | { kind: "applied"; enrolmentId: string; status: string }
  | { kind: "applied"; classId: string }
  | { kind: "duplicate" }
  | { kind: "ignored"; reason: string }
  | { kind: "not_found" }
  // Would skip a §12.4 step, e.g. completed before attended: the LMS retries.
  | { kind: "out_of_order"; from: string; to: string }
  | { kind: "invalid"; reason: string };

async function claim(e: LmsInboundEvent): Promise<boolean> {
  const sql = db();
  const [row] = await sql`
    INSERT INTO integration_event (source, external_event_id, payload)
    VALUES ('lms', ${e.messageId},
            ${sql.json({ type: e.type, enrolmentId: e.data.enrolmentId ?? null } as never)})
    ON CONFLICT (source, external_event_id) DO NOTHING
    RETURNING id`;
  if (row) return true;
  const [existing] = await sql`
    SELECT status FROM integration_event
    WHERE source = 'lms' AND external_event_id = ${e.messageId}`;
  return existing?.status === "received" || existing?.status === "failed";
}

async function settle(
  e: LmsInboundEvent,
  status: "processed" | "ignored" | "failed" | "received",
  error: string | null = null,
) {
  await db()`
    UPDATE integration_event
    SET status = ${status}, error = ${error}, updated_at = now(),
        processed_at = ${status === "received" ? null : new Date()}
    WHERE source = 'lms' AND external_event_id = ${e.messageId}`;
}

// The LMS cohorts of one course; a parameter so tests need no LMS database.
export type ReadCohorts = (courseId: string) => Promise<Row[]>;

export async function processLmsEvent(
  e: LmsInboundEvent,
  readCohorts: ReadCohorts = lmsCohortsOfCourse,
): Promise<LmsInboundResult> {
  if (!(await claim(e))) return { kind: "duplicate" };
  try {
    const result =
      e.type === LMS_CLASS_CREATED_TYPE
        ? await applyClassCreated(e, readCohorts)
        : await apply(e);
    // Out of order: leave it claimable, so the LMS's retry runs it again.
    if (result.kind === "out_of_order")
      await settle(
        e,
        "received",
        `out of order: ${result.from} → ${result.to}`,
      );
    else
      await settle(
        e,
        result.kind === "applied" || result.kind === "duplicate"
          ? "processed"
          : "ignored",
        result.kind === "applied" || result.kind === "duplicate"
          ? null
          : result.kind,
      );
    return result;
  } catch (err) {
    await settle(e, "failed", err instanceof Error ? err.message : String(err));
    throw err;
  }
}

// class.created. The class itself is read from the LMS (the notice only names
// it), so the CRM gets the same row the nightly sync would make. Under the
// sync's advisory lock, so the two never make the class twice.
async function applyClassCreated(
  e: LmsInboundEvent,
  readCohorts: ReadCohorts,
): Promise<LmsInboundResult> {
  const { classId, courseId } = e.data;
  if (
    typeof classId !== "string" ||
    !isUuid(classId) ||
    typeof courseId !== "string" ||
    !isUuid(courseId)
  )
    return {
      kind: "invalid",
      reason: "data.classId and data.courseId must be uuids",
    };
  if (SKIPPED_LMS_COURSES.includes(courseId))
    return { kind: "ignored", reason: "free or test course, not synced" };
  const rows = await readCohorts(courseId);
  const k = rows.find((r) => r.id === classId);
  if (!k) return { kind: "ignored", reason: "class not found in the LMS" };

  return withTransaction(async (): Promise<LmsInboundResult> => {
    const sql = db();
    await sql`SELECT pg_advisory_xact_lock(${SYNC_LOCK_KEY})`;
    const [{ today }] = await sql`
      SELECT (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date::text AS today`;
    if (lmsDay(k.end_date) < today)
      return { kind: "ignored", reason: "class already ended" };
    const [course] = await sql`SELECT 1 FROM course WHERE id = ${courseId}`;
    if (!course)
      return { kind: "ignored", reason: "course not in the CRM yet" };
    const [linkedAlready] = await sql`
      SELECT 1 FROM class WHERE id = ${classId} OR lms_cohort_id = ${classId}`;
    if (linkedAlready) return { kind: "duplicate" };

    // The same inputs the sync gives classIdForCohort, for this course only.
    const cohortIds = rows.map((r) => r.id as string);
    const importClasses = await sql<ImportClass[]>`
      SELECT id, code, course_id, start_date::text AS start_date, language, status,
             coalesce(notes LIKE ${IMPORT_CLASS_NOTE + "%"}, false) AS guessed_language
      FROM class
      WHERE course_id = ${courseId}
        AND id <> ALL(${cohortIds})
        AND (lms_cohort_id IS NULL OR lms_cohort_id = ANY(${cohortIds}))`;
    const linked = new Map(
      (
        await sql`SELECT id, lms_cohort_id FROM class WHERE lms_cohort_id IS NOT NULL`
      ).map((r) => [r.lms_cohort_id as string, r.id as string]),
    );
    const cohorts: Cohort[] = rows.map((r) => ({
      id: r.id,
      slug: r.slug,
      course_id: r.course_id,
      start_date: lmsDay(r.start_date),
      language: lmsLanguage(r.language),
    }));
    const warnings: string[] = [];
    const id = classIdForCohort(
      cohorts.find((c) => c.id === classId)!,
      new Set(), // the class isn't in the CRM under its LMS id: checked above
      importClasses,
      cohorts,
      warnings,
      linked,
    );
    for (const w of warnings) console.warn(`lms class.created: ${w}`);

    const adopted = importClasses.find((c) => c.id === id);
    // Staff cancelled it: the sync leaves such a class and its seats alone.
    if (adopted?.status === "cancelled")
      return { kind: "ignored", reason: "class cancelled in the CRM" };
    if (adopted)
      // A class the CRM made keeps its code (/register finds classes by it).
      await sql`
        UPDATE class SET start_date = ${lmsDay(k.start_date)},
                         end_date = ${lmsDay(k.end_date)},
                         language = ${lmsLanguage(k.language)},
                         lms_cohort_id = ${classId}
        WHERE id = ${id}`;
    else
      await sql`INSERT INTO class ${sql({
        ...lmsClassRow(k, {
          id,
          code: k.slug,
          seats: 1, // just made: no seats yet
          completed: false,
          status: null,
        }),
        lms_cohort_id: classId,
      } as never)}`;
    await writeAudit({
      userId: null,
      action: adopted ? "update" : "create",
      entity: "class",
      entityId: id,
      before: null,
      after: { lms_cohort_id: classId, source: "lms", by: "class.created" },
    });
    return { kind: "applied", classId: id };
  });
}

async function applyProgress(e: LmsInboundEvent): Promise<LmsInboundResult> {
  const enrolmentId = e.data.enrolmentId;
  if (typeof enrolmentId !== "string" || !isUuid(enrolmentId))
    return { kind: "invalid", reason: "data.enrolmentId must be a uuid" };
  const pct = e.data.progressPct;
  if (typeof pct !== "number" || !Number.isInteger(pct) || pct < 0 || pct > 100)
    return { kind: "invalid", reason: "data.progressPct must be 0 to 100" };
  const sql = db();
  const [row] = await sql`
    UPDATE enrolment
    SET progress_pct = ${pct}, progress_updated_at = now()
    WHERE id = ${enrolmentId}
      AND (progress_pct IS NULL OR progress_pct < ${pct})
    RETURNING id, status`;
  if (row)
    return { kind: "applied", enrolmentId, status: row.status as string };
  const [exists] =
    await sql`SELECT status FROM enrolment WHERE id = ${enrolmentId}`;
  return exists ? { kind: "duplicate" } : { kind: "not_found" };
}

async function apply(e: LmsInboundEvent): Promise<LmsInboundResult> {
  if (e.type === LMS_PROGRESS_TYPE) return applyProgress(e);
  if (!(e.type in LMS_INBOUND_TYPES))
    return { kind: "ignored", reason: `not handled: ${e.type}` };
  const to = LMS_INBOUND_TYPES[e.type as InboundType];
  const enrolmentId = e.data.enrolmentId;
  if (typeof enrolmentId !== "string" || !isUuid(enrolmentId))
    return { kind: "invalid", reason: "data.enrolmentId must be a uuid" };

  let completedAt: Date | null = null;
  let certificateNo: string | null = null;
  if (to === "completed") {
    const at = e.data.completedAt;
    completedAt = typeof at === "string" ? new Date(at) : new Date();
    if (Number.isNaN(completedAt.getTime()))
      return { kind: "invalid", reason: "data.completedAt is not a date" };
    const cert = e.data.certificateNo;
    if (
      cert !== undefined &&
      cert !== null &&
      (typeof cert !== "string" || !cert.trim())
    )
      return { kind: "invalid", reason: "data.certificateNo must be text" };
    certificateNo = typeof cert === "string" ? cert.trim().slice(0, 100) : null;
  }

  return withTransaction(async (): Promise<LmsInboundResult> => {
    const sql = db();
    const [before] = await sql`
      SELECT e.id, e.status, e.certificate_no, c.mode AS class_mode
      FROM enrolment e JOIN class c ON c.id = e.class_id
      WHERE e.id = ${enrolmentId} FOR UPDATE OF e`;
    if (!before) return { kind: "not_found" };
    const from = before.status as string;
    if (from === to) return { kind: "duplicate" };
    // Self-paced online course: the LMS has no attendance step, so a
    // completion may skip onboarded/attended. In-person and hybrid classes
    // still go step by step.
    const selfPaced =
      to === "completed" &&
      before.class_mode === "online" &&
      (from === "confirmed" || from === "onboarded");
    if (!selfPaced && !canChangeTo(from, to))
      return { kind: "out_of_order", from, to };

    if (certificateNo) {
      const [taken] = await sql`
        SELECT 1 FROM enrolment
        WHERE certificate_no = ${certificateNo} AND id <> ${enrolmentId}`;
      if (taken)
        return {
          kind: "invalid",
          reason: "certificateNo is already on another enrolment",
        };
    }

    await sql`
      UPDATE enrolment SET
        status = ${to},
        progress_pct = ${to === "completed" ? 100 : sql`progress_pct`},
        progress_updated_at = ${to === "completed" ? sql`now()` : sql`progress_updated_at`},
        completed_at = ${to === "completed" ? completedAt : sql`completed_at`},
        certificate_no = ${certificateNo ?? sql`certificate_no`}
      WHERE id = ${enrolmentId}`;
    await writeAudit({
      userId: null,
      action: "update",
      entity: "enrolment",
      entityId: enrolmentId,
      before: { status: from },
      after: {
        status: to,
        ...(certificateNo ? { certificate_no: certificateNo } : {}),
        source: "lms",
      },
    });
    return { kind: "applied", enrolmentId, status: to };
  });
}
