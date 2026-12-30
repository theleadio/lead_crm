import type postgres from "postgres";
import { groupPayerSql, otherCopySql } from "../enrolments/payment-status.ts";
import { writeAudit } from "../audit.ts";
import {
  canConfirmHrdcMoney,
  canWriteDealIn,
  masksContactDetails,
  permissionFor,
  type Viewer,
} from "../auth/permissions.ts";
import { brochureClassJoin } from "../classes/brochure.ts";
import { classFullName } from "../classes/types.ts";
import { isUuid } from "../people/service.ts";
import { db, withTransaction } from "../sql.ts";
import type { DealCreateBody } from "../validation/deal.ts";
import { adColumnsSql, adJoinSql, toDealAd } from "./ad-info.ts";
import { linkParticipants } from "./company-link.ts";
import { NO_QUOTATION } from "./hrdc-files.ts";
import { syncHrdcDeadlineTask } from "./hrdc-task.ts";
import { sideLock } from "./side-lock.ts";
import { fillHrdcValue, hrdcValue } from "./hrdc-value.ts";
import {
  CORPORATE_GATED_STAGES,
  missingCorporateFields,
  missingHrdcFields,
} from "./stage-rules.ts";
import { maskEmail, maskPhone } from "../format/mask.ts";
import { advanceHrdc, hasLivePayment, switchBoard } from "./stage-service.ts";
import type {
  DealDetail,
  DealEnrolment,
  DealTask,
  DealUpdate,
  LinkedEnquiry,
  Pipeline,
  StageHistoryEntry,
} from "./types.ts";

// Service layer for spec §9.6 Deal detail: GET /api/deals/:id (§7.1) and
// PATCH /api/deals/:id (§7). Stage is not written here — it moves through
// moveDealStage() in stage-service.ts, the only writer of deal.stage (§12.5).

export type DetailResult =
  | { kind: "ok"; deal: DealDetail }
  | { kind: "not_found" }
  | { kind: "forbidden" };

export type UpdateResult =
  | { kind: "ok"; deal: DealDetail }
  | { kind: "not_found" }
  | { kind: "forbidden" }
  | { kind: "stale" }
  | { kind: "invalid"; fields: Record<string, string> }
  | { kind: "corporate_fields_missing"; stage: string; missing: string[] }
  | { kind: "lost_reason_required"; message: string };

const ref = (id: string | null, name: string | null) =>
  id ? { id, name: name ?? "" } : null;

// GET /api/deals/:id. Five lookups in one query, then history, tasks and
// enrolments together — a detail view, so the panels are unpaginated.
export async function getDealDetail(
  id: string,
  viewer: Viewer,
): Promise<DetailResult> {
  if (!permissionFor(viewer, "deal", "read").allowed)
    return { kind: "forbidden" };
  if (!isUuid(id)) return { kind: "not_found" };

  const sql = db();
  const [row] =
    await sql`SELECT ${dealSql(sql)} WHERE d.id = ${id} AND d.deleted_at IS NULL`;
  if (!row) return { kind: "not_found" };

  const [history, tasks, enrolments, enquiries] = await Promise.all([
    sql`SELECT h.id, h.from_stage, h.to_stage, h.changed_at, u.full_name AS changed_by
        FROM deal_stage_history h
        LEFT JOIN app_user u ON u.id = h.changed_by
        WHERE h.deal_id = ${id} ORDER BY h.changed_at DESC, h.id DESC`,
    sql`SELECT t.id, t.type, t.title, t.due_at, t.done_at, u.full_name AS assigned_to
        FROM task t LEFT JOIN app_user u ON u.id = t.assigned_user_id
        WHERE t.deal_id = ${id}
        ORDER BY (t.done_at IS NOT NULL), t.due_at NULLS LAST, t.id`,
    sql`SELECT e.id, e.status, e.price_paid_myr, e.funding_type, e.sheet_payment, ${groupPayerSql(sql)} AS group_payer, (c.price_myr = 0) AS free_class, ${otherCopySql(sql, "e", "c")} AS other_copy, c.code AS class_code,
               cc.name_en AS course_name, c.language::text AS language,
               c.start_date::text AS start_date, c.end_date::text AS end_date,
               e.person_id, p.full_name AS person_name, p.ic_number,
               p.version::int AS person_version
        FROM enrolment e JOIN person p ON p.id = e.person_id
        LEFT JOIN class c ON c.id = e.class_id
        LEFT JOIN course cc ON cc.id = c.course_id
        WHERE e.deal_id = ${id} ORDER BY e.created_at`,
    sql`SELECT id, channel, category, status, first_message_at
        FROM enquiry WHERE deal_id = ${id}
        ORDER BY first_message_at NULLS LAST, id LIMIT 1`,
  ]);

  return {
    kind: "ok",
    deal: toDetail(
      row,
      history,
      tasks,
      enrolments,
      enquiries[0],
      masksContactDetails(viewer.role),
      canConfirmHrdcMoney(viewer),
    ),
  };
}

// The deal with its five lookups. Expects deal aliased as `d`.
function dealSql(sql: postgres.Sql) {
  return sql`
    d.id, d.pipeline, d.stage, d.headcount, d.amount_myr, d.funding_type,
    d.hrdc_grant_ref,
    d.hrdc_approval_date::text AS hrdc_approval_date,
    d.hrdc_deadline_date::text AS hrdc_deadline_date,
    d.hrdc_jd14_at, jd.full_name AS jd14_by, d.hrdc_claimed_at,
    cb.full_name AS claimed_by, d.hrdc_document_key IS NOT NULL AS has_quotation,
    d.hrdc_quote_id::float8 AS quote_id, d.hrdc_quote_number, d.hrdc_quote_link,
    bc.id AS brochure_class_id, bc.start_date::text AS brochure_start,
    bc.end_date::text AS brochure_end,
    bc.hrdc_brochure_key IS NOT NULL AS has_brochure,
    co.hrdc_user_guide_key IS NOT NULL AS has_user_guide,
    d.hrdc_email_sent_at, d.hrdc_request,
    d.won_at, d.lost_at, d.stage_changed_at, d.created_at,
    d.checkout_url, d.checkout_sent_at,
    d.version::int AS version,
    p.id AS person_id, p.full_name AS person_name, p.email AS person_email,
    p.phone AS person_phone, p.phone_e164 AS person_phone_e164,
    p.version::int AS person_version,
    comp.id AS company_id, comp.legal_name AS company_name,
    co.id AS course_id, co.name_en AS course_name,
    cl.id AS class_id, cl.code AS class_code, clc.name_en AS class_course,
    cl.language::text AS class_language, cl.start_date::text AS class_start,
    cl.end_date::text AS class_end,
    u.id AS owner_id, u.full_name AS owner_name,
    lr.id AS lost_reason_id, lr.code AS lost_reason_code, lr.label_en AS lost_reason_label,
    ${adColumnsSql(sql)}
  FROM deal d
  JOIN person p ON p.id = d.person_id
  LEFT JOIN company comp ON comp.id = d.company_id
  LEFT JOIN course co ON co.id = d.course_id
  LEFT JOIN class cl ON cl.id = d.class_id
  LEFT JOIN course clc ON clc.id = cl.course_id
  ${brochureClassJoin(sql)}
  LEFT JOIN app_user u ON u.id = d.owner_user_id
  LEFT JOIN app_user jd ON jd.id = d.hrdc_jd14_by
  LEFT JOIN app_user cb ON cb.id = d.hrdc_claimed_by
  LEFT JOIN lost_reason lr ON lr.id = d.lost_reason_id
  ${adJoinSql(sql)}`;
}

function toDetail(
  r: postgres.Row,
  history: postgres.Row[],
  tasks: postgres.Row[],
  enrolments: postgres.Row[],
  enquiry: postgres.Row | undefined,
  masked: boolean,
  seesRequest: boolean,
): DealDetail {
  return {
    id: r.id,
    pipeline: r.pipeline,
    stage: r.stage,
    person: { id: r.person_id, name: r.person_name },
    company: ref(r.company_id, r.company_name),
    course: ref(r.course_id, r.course_name),
    class: r.class_id
      ? {
          id: r.class_id,
          name: classFullName({
            code: r.class_code,
            courseName: r.class_course,
            language: r.class_language,
            startDate: r.class_start,
            endDate: r.class_end,
          }),
        }
      : null,
    owner: ref(r.owner_id, r.owner_name),
    headcount: r.headcount,
    amountMyr: r.amount_myr,
    fundingType: r.funding_type,
    hrdcGrantRef: r.hrdc_grant_ref,
    hrdcApprovalDate: r.hrdc_approval_date,
    hrdcDeadlineDate: r.hrdc_deadline_date,
    contact: {
      email: masked ? maskEmail(r.person_email) : r.person_email,
      phone: masked
        ? maskPhone(r.person_phone_e164 ?? r.person_phone)
        : r.person_phone,
      version: r.person_version,
    },
    hrdc: {
      jd14: tickState(r.hrdc_jd14_at, r.jd14_by),
      claimed: tickState(r.hrdc_claimed_at, r.claimed_by),
      hasQuotation: r.has_quotation,
      quote: r.quote_id && {
        id: r.quote_id,
        number: r.hrdc_quote_number,
        link: r.hrdc_quote_link,
      },
      hasBrochure: r.has_brochure,
      hasUserGuide: r.has_user_guide,
      brochureClass: r.brochure_class_id && {
        id: r.brochure_class_id,
        startDate: r.brochure_start,
        endDate: r.brochure_end,
      },
      emailSentAt: iso(r.hrdc_email_sent_at),
      request: seesRequest ? r.hrdc_request : null,
    },
    lostReason: r.lost_reason_id
      ? {
          id: r.lost_reason_id,
          code: r.lost_reason_code,
          labelEn: r.lost_reason_label,
        }
      : null,
    wonAt: iso(r.won_at),
    lostAt: iso(r.lost_at),
    stageChangedAt: new Date(r.stage_changed_at).toISOString(),
    checkoutUrl: r.checkout_url,
    checkoutSentAt: iso(r.checkout_sent_at),
    createdAt: new Date(r.created_at).toISOString(),
    version: r.version,
    stageHistory: history.map((h): StageHistoryEntry => ({
      id: h.id,
      fromStage: h.from_stage,
      toStage: h.to_stage,
      changedAt: new Date(h.changed_at).toISOString(),
      changedBy: h.changed_by,
    })),
    tasks: tasks.map((t): DealTask => ({
      id: t.id,
      type: t.type,
      title: t.title,
      dueAt: iso(t.due_at),
      assignedTo: t.assigned_to,
      doneAt: iso(t.done_at),
    })),
    enquiry: enquiry
      ? ({
          id: enquiry.id,
          channel: enquiry.channel,
          category: enquiry.category,
          status: enquiry.status,
          firstMessageAt: iso(enquiry.first_message_at),
        } satisfies LinkedEnquiry)
      : null,
    ad: toDealAd(r),
    enrolments: enrolments.map((e): DealEnrolment => ({
      id: e.id,
      className: e.class_code
        ? classFullName({
            code: e.class_code,
            courseName: e.course_name,
            language: e.language,
            startDate: e.start_date,
            endDate: e.end_date,
          })
        : null,
      status: e.status,
      pricePaidMyr: e.price_paid_myr,
      fundingType: e.funding_type,
      sheetPayment: e.sheet_payment,
      groupPayer: (e.group_payer as string | null) ?? null,
      startDate: e.start_date,
      freeClass: e.free_class === true,
      otherCopy: e.other_copy === true,
      personId: e.person_id,
      personName: e.person_name,
      personVersion: e.person_version,
      icNumber: masked && e.ic_number ? "••••" : e.ic_number,
    })),
  };
}

const iso = (v: Date | null) => (v ? new Date(v).toISOString() : null);

const tickState = (at: Date | null, by: string | null) =>
  at ? { at: new Date(at).toISOString(), by } : null;

const ADVANCES = [
  "company_id",
  "headcount",
  "funding_type",
  "hrdc_grant_ref",
  "hrdc_approval_date",
];

// The editable fields, mapped to their columns. Stage, pipeline, person and
// the server-set timestamps are absent on purpose (proposal Q1).
const COLUMNS = {
  companyId: "company_id",
  courseId: "course_id",
  classId: "class_id",
  headcount: "headcount",
  amountMyr: "amount_myr",
  fundingType: "funding_type",
  hrdcGrantRef: "hrdc_grant_ref",
  hrdcApprovalDate: "hrdc_approval_date",
  hrdcDeadlineDate: "hrdc_deadline_date",
  ownerId: "owner_user_id",
  lostReasonId: "lost_reason_id",
} as const;

// PATCH /api/deals/:id. One transaction, deal locked, If-Match in the
// UPDATE's WHERE so a stale edit is 0 rows rather than a second read.
export async function updateDeal(
  id: string,
  body: DealUpdate,
  ifMatch: number,
  viewer: Viewer,
): Promise<UpdateResult> {
  if (!canWriteDealIn(viewer, "corporate")) return { kind: "forbidden" };
  if (!isUuid(id)) return { kind: "not_found" };

  return withTransaction(async (): Promise<UpdateResult> => {
    const sql = db();
    const [deal] = await sql`
      SELECT id, pipeline, stage, person_id, company_id, course_id, class_id,
             owner_user_id, headcount, amount_myr, funding_type, hrdc_grant_ref,
             lost_reason_id, hrdc_quote_id, hrdc_quote_number, hrdc_quote_link,
             hrdc_document_key,
             hrdc_approval_date::text AS hrdc_approval_date,
             hrdc_deadline_date::text AS hrdc_deadline_date,
             hrdc_jd14_at::text AS jd14_at, hrdc_claimed_at::text AS claimed_at
      FROM deal WHERE id = ${id} AND deleted_at IS NULL
      FOR UPDATE`;
    if (!deal) return { kind: "not_found" };
    if (!canWriteDealIn(viewer, deal.pipeline)) return { kind: "forbidden" };

    const invalid = await checkReferences(body);
    if (invalid) return { kind: "invalid", fields: invalid };

    const lost = await checkLostReason(body, deal.stage);
    if (lost) return lost;

    // The funding decides the board: HRDC deals have their own (22 Dec 2026).
    // A closed deal stays where it was closed.
    let board: Pipeline = deal.pipeline;
    // An Individual deal already on HRDC funding moves when it is sent again.
    const fundingChanged = body.fundingType !== deal.funding_type;
    if (body.fundingType && (fundingChanged || body.fundingType === "hrdc")) {
      const refuse = (message: string): UpdateResult => ({
        kind: "invalid",
        fields: { fundingType: message },
      });
      const closed = deal.stage === "won" || deal.stage === "lost";
      if (body.fundingType === "hrdc") {
        if (deal.pipeline === "individual" && !closed) {
          const paid = await hasLivePayment(id);
          if (paid && fundingChanged)
            return refuse(
              "This deal already has a payment. Refund or cancel it first.",
            );
          if (!paid) board = "corporate";
        }
      } else if (deal.pipeline === "corporate") {
        if (deal.stage === "new") board = "individual";
        else if (deal.stage !== "lost")
          return refuse("Move the deal back to New first.");
      }
      // Changing sides leaves a quotation, payment or seat behind.
      const why = board === deal.pipeline ? null : await sideLock(id);
      if (why)
        return refuse(`The funding type can't change. ${why} Ask Shawn.`);
    }

    // A company quotation is for one class: it goes first.
    const newClass =
      body.classId !== undefined && body.classId !== deal.class_id;
    const newCourse =
      body.courseId !== undefined && body.courseId !== deal.course_id;
    if (newClass || newCourse) {
      const quoted = await sql`
        SELECT q.class_id, c.course_id FROM company_quotation q
        JOIN class c ON c.id = q.class_id
        WHERE q.deal_id = ${id} AND q.status NOT IN ('void', 'paid')`;
      if (
        quoted.length &&
        ((newClass && !quoted.some((r) => r.class_id === body.classId)) ||
          (newCourse && !quoted.some((r) => r.course_id === body.courseId)))
      )
        return {
          kind: "invalid",
          fields: {
            [newClass ? "classId" : "courseId"]:
              "This deal has a company quotation for another class. Cancel the quotation first.",
          },
        };
    }

    const classError = await checkClass(id, body, deal);
    if (classError) return { kind: "invalid", fields: { classId: classError } };

    // Funding type off hrdc clears the three HRDC values in the same save
    // (§12.6 fields belong to hrdc funding only).
    const patch: Record<string, unknown> = {};
    for (const [key, column] of Object.entries(COLUMNS))
      if (body[key as keyof DealUpdate] !== undefined)
        patch[column] = body[key as keyof DealUpdate];
    // Another course: a class of the old one goes, unless people sit in it.
    if (
      body.courseId !== undefined &&
      body.courseId !== deal.course_id &&
      (body.classId === undefined || body.classId === deal.class_id) &&
      deal.class_id &&
      !(await hasSeats(id))
    )
      patch.class_id = null;
    if (body.fundingType !== undefined && body.fundingType !== "hrdc") {
      patch.hrdc_grant_ref = null;
      patch.hrdc_approval_date = null;
      patch.hrdc_deadline_date = null;
    }

    // A quotation is made out to one company: another must never be sent it.
    if (
      deal.company_id &&
      body.companyId !== undefined &&
      body.companyId !== deal.company_id
    )
      Object.assign(patch, NO_QUOTATION);

    // Value follows the HRDC fee while it is blank or still that figure; one
    // that staff typed stays.
    const onHrdc = (pipeline: string, funding: unknown) =>
      pipeline === "corporate" && funding === "hrdc";
    const now = { ...deal, ...patch };
    const was = onHrdc(deal.pipeline, deal.funding_type);
    const is = onHrdc(board, now.funding_type);
    if (
      body.amountMyr === undefined &&
      deal.stage !== "won" &&
      deal.stage !== "lost" &&
      (was !== is ||
        now.course_id !== deal.course_id ||
        now.headcount !== deal.headcount)
    ) {
      const old = was ? await hrdcValue(deal.course_id, deal.headcount) : null;
      if (deal.amount_myr === null || deal.amount_myr === old) {
        const value = is ? await hrdcValue(now.course_id, now.headcount) : null;
        if (value !== deal.amount_myr) patch.amount_myr = value;
      }
    }

    // §12.5: a corporate deal from Grant approved on keeps company, headcount and
    // funding type. Refused here so the 001 CHECK never reports it.
    const after = { ...deal, ...patch };
    if (CORPORATE_GATED_STAGES.includes(deal.stage)) {
      const missing = missingCorporateFields({
        pipeline: after.pipeline,
        companyId: after.company_id,
        headcount: after.headcount,
        fundingType: after.funding_type,
      });
      // Only what this edit clears: a deal already short of one stays editable.
      if (deal.pipeline === "corporate") {
        const short = (d: typeof after) =>
          missingHrdcFields(
            {
              jd14At: d.jd14_at,
              claimedAt: d.claimed_at,
            },
            deal.stage,
          );
        const already = short(deal);
        missing.push(...short(after).filter((f) => !already.includes(f)));
      }
      if (missing.length)
        return { kind: "corporate_fields_missing", stage: deal.stage, missing };
    }

    // §7 (v1.7): the row's integer version, bumped by the 005 trigger. No
    // row matched means either someone else saved first or the deal is gone
    // — the deal was read FOR UPDATE above, so it still exists here and the
    // answer is `stale`; a deleted deal already returned not_found.
    const [updated] = await sql`
      UPDATE deal SET ${sql(patch)}
      WHERE id = ${id} AND version = ${ifMatch}
      RETURNING id`;
    if (!updated) return { kind: "stale" };

    // Only the fields that actually changed (§4 audit).
    const before: Record<string, unknown> = {};
    const changed: Record<string, unknown> = {};
    for (const [column, value] of Object.entries(patch))
      if (String(deal[column] ?? "") !== String(value ?? "")) {
        before[column] = deal[column];
        changed[column] = value;
      }
    if (Object.keys(changed).length)
      await writeAudit({
        userId: viewer.id,
        action: "update",
        entity: "deal",
        entityId: id,
        before,
        after: changed,
      });

    if (board !== deal.pipeline) {
      await switchBoard(id, board, viewer);
      // The switch may have set the headcount.
      if (body.amountMyr === undefined) await fillHrdcValue(id, viewer.id);
    }

    const newCompany = after.company_id !== deal.company_id;
    if (newCompany || board !== deal.pipeline)
      await linkParticipants(
        id,
        viewer.id,
        newCompany ? deal.company_id : null,
      );

    await syncHrdcDeadlineTask(
      {
        id,
        personId: deal.person_id,
        ownerUserId: after.owner_user_id,
        pipeline: board,
        stage: board === deal.pipeline ? deal.stage : "new",
        fundingType: after.funding_type,
        hrdcDeadlineDate: after.hrdc_deadline_date,
        hrdcGrantRef: after.hrdc_grant_ref,
      },
      viewer,
    );

    // Something that was blank is now filled in, which may be all the next HRDC
    // stage was waiting for. Other edits never move a deal staff put back.
    if (
      ADVANCES.some((column) => deal[column] == null && patch[column] != null)
    )
      await advanceHrdc(id, viewer);

    // Editing a field is not contact activity (§12.9) — no
    // touchPersonActivity call here, deliberately.
    const result = await getDealDetail(id, viewer);
    return result.kind === "ok"
      ? { kind: "ok", deal: result.deal }
      : { kind: "not_found" };
  });
}

// Every id in the body must name a live record. Checked before any write so
// a bad id is a 400 with a field message, not a foreign-key error.
async function checkReferences(
  body: DealUpdate,
): Promise<Record<string, string> | null> {
  const sql = db();
  const fields: Record<string, string> = {};

  if (body.companyId) {
    const rows =
      await sql`SELECT 1 FROM company WHERE id = ${body.companyId} AND deleted_at IS NULL`;
    if (!rows.length) fields.companyId = "That company doesn't exist.";
  }
  if (body.courseId) {
    const rows = await sql`SELECT 1 FROM course WHERE id = ${body.courseId}`;
    if (!rows.length) fields.courseId = "That course doesn't exist.";
  }
  if (body.ownerId) {
    const rows =
      await sql`SELECT 1 FROM app_user WHERE id = ${body.ownerId} AND is_active`;
    if (!rows.length) fields.ownerId = "Pick an active user.";
  }

  return Object.keys(fields).length ? fields : null;
}

async function hasSeats(dealId: string): Promise<boolean> {
  const rows = await db()`
    SELECT 1 FROM enrolment
    WHERE deal_id = ${dealId}
      AND status NOT IN ('transferred', 'cancelled', 'refunded') LIMIT 1`;
  return rows.length > 0;
}

// A deal's class can be picked by hand while nobody has a seat. After that it
// follows the seats, or the deal and its participants would disagree.
async function checkClass(
  dealId: string | null,
  body: { classId?: string | null; courseId?: string | null },
  deal: { class_id?: string | null; course_id?: string | null },
): Promise<string | null> {
  if (body.classId === undefined || body.classId === (deal.class_id ?? null))
    return null;
  if (dealId && (await hasSeats(dealId)))
    return "Participants already have seats. Transfer them to another class instead.";
  if (!body.classId) return null;
  const [cls] = await db()`
    SELECT course_id, status FROM class WHERE id = ${body.classId}`;
  if (!cls) return "That class doesn't exist.";
  if (cls.status === "cancelled") return "That class is cancelled.";
  const courseId = body.courseId === undefined ? deal.course_id : body.courseId;
  return cls.course_id === courseId
    ? null
    : "That class is for another course.";
}

// §12.5 + proposal Q4: while the deal is lost, the reason may be swapped for
// another active one. Never cleared, never set on another stage. A
// correction, so no history row and no event.
async function checkLostReason(
  body: DealUpdate,
  stage: string,
): Promise<UpdateResult | null> {
  if (body.lostReasonId === undefined) return null;
  if (stage !== "lost")
    return {
      kind: "lost_reason_required",
      message:
        "A lost reason belongs to a lost deal. Move the deal to Lost instead.",
    };
  // The 001 CHECK keeps a lost deal's reason present, so it cannot be cleared.
  if (body.lostReasonId === null)
    return {
      kind: "lost_reason_required",
      message: "A lost deal keeps a reason. Pick another one instead.",
    };
  const [reason] = await db()`
    SELECT id FROM lost_reason WHERE id = ${body.lostReasonId} AND is_active`;
  if (!reason)
    return {
      kind: "lost_reason_required",
      message: "Pick an active lost reason.",
    };
  return null;
}

export type CreateResult =
  | { kind: "created"; deal: DealDetail }
  | { kind: "forbidden" }
  // The person is gone, merged away or never existed.
  | { kind: "not_found" }
  | { kind: "invalid"; fields: Record<string, string> };

// POST /api/deals (§7) — the New deal control on §9.5 and §9.2. Two fields
// the form cannot set: `stage`, because every deal starts in `new` and moves
// only through POST /api/deals/:id/stage, which owns the history row and
// DealStageChanged (§12.5); and `classId`, which the enrolment sets (§9.6).
// §12.5's corporate gate is not checked here — it bites on the way out of
// `new`, and a corporate deal is often opened before the company,
// headcount and funding type are known.
export async function createDeal(
  body: DealCreateBody,
  viewer: Viewer,
): Promise<CreateResult> {
  // HRDC funding and the HRDC board go together, whichever one was picked.
  const pipeline = body.fundingType === "hrdc" ? "corporate" : body.pipeline;
  if (!canWriteDealIn(viewer, pipeline)) return { kind: "forbidden" };

  return withTransaction(async (): Promise<CreateResult> => {
    const sql = db();
    const [person] = await sql`
      SELECT id FROM person
      WHERE id = ${body.personId} AND deleted_at IS NULL
        AND merged_into_id IS NULL`;
    if (!person) return { kind: "not_found" };

    const invalid = await checkReferences(body);
    if (invalid) return { kind: "invalid", fields: invalid };

    const classError = await checkClass(null, body, {});
    if (classError) return { kind: "invalid", fields: { classId: classError } };

    // Unowned is a choice the form can make (null), so only an absent
    // ownerId falls back to the person creating it.
    const row: Record<string, unknown> = {
      pipeline,
      stage: "new",
      person_id: body.personId,
      owner_user_id: body.ownerId === undefined ? viewer.id : body.ownerId,
      created_by: viewer.id,
    };
    for (const [key, column] of Object.entries(COLUMNS)) {
      if (key === "ownerId" || key === "lostReasonId") continue;
      const value = body[key as keyof DealCreateBody];
      if (value !== undefined) row[column] = value;
    }
    if (pipeline === "corporate") row.funding_type = "hrdc";

    const [created] = await sql`INSERT INTO deal ${sql(row)} RETURNING id`;

    // No DealStageChanged: §11.1 raises that on a move, and a deal opening in
    // `new` has not moved. No deal_stage_history row either — the panel reads
    // moves, and `created_at` already says when `new` began.
    await writeAudit({
      userId: viewer.id,
      action: "create",
      entity: "deal",
      entityId: created.id as string,
      before: null,
      after: row,
    });
    await fillHrdcValue(created.id as string, viewer.id);
    await syncHrdcDeadlineTask(
      {
        id: created.id as string,
        personId: body.personId,
        ownerUserId: row.owner_user_id as string | null,
        pipeline,
        stage: "new",
        fundingType: (row.funding_type as string | undefined) ?? null,
        hrdcDeadlineDate: body.hrdcDeadlineDate ?? null,
        hrdcGrantRef: null,
      },
      viewer,
    );

    const result = await getDealDetail(created.id as string, viewer);
    return result.kind === "ok"
      ? { kind: "created", deal: result.deal }
      : { kind: "not_found" };
  });
}
