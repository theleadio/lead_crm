import {
  canConfirmHrdcMoney,
  canWriteDealIn,
  type Viewer,
} from "../auth/permissions.ts";
import { writeAudit } from "../audit.ts";
import { emailConfirmedSeat } from "../classes/onboarding.ts";
import { raiseEvent } from "../events/raise.ts";
import { isUuid } from "../people/service.ts";
import { cancelForLostDeal } from "../quotations/lost.ts";
import { db, withTransaction } from "../sql.ts";
import type { DealStageBody } from "../validation/deal.ts";
import { confirmHrdcSeats } from "./hrdc-seats.ts";
import {
  completeHrdcDeadlineTask,
  syncHrdcDeadlineTask,
  waitsForGrant,
} from "./hrdc-task.ts";
import { cardSql, toCard } from "./service.ts";
import { checkMove, type MoveCode } from "./stage-rules.ts";
import {
  STAGES,
  type DealCard,
  type LostReasonOption,
  type Pipeline,
} from "./types.ts";

export type MovedDeal = DealCard & { lostReason: LostReasonOption | null };

export type MoveResult =
  | { kind: "ok"; deal: MovedDeal }
  | { kind: "not_found" }
  | { kind: "forbidden" }
  | { kind: "deal_has_payment" }
  | { kind: "quotation_busy"; message: string }
  | { kind: "rule"; code: MoveCode; missing?: string[]; pipeline: Pipeline };

// POST /api/deals/:id/stage — spec §12.5 (+ §12.6 won guard and
// hrdc_deadline task). The only writer of deal.stage: the board, deal
// detail, enquiry convert and the website all come through here. One
// transaction with the deal row locked, so two moves of the same deal run
// one after the other and history stays in order.
export async function moveDealStage(
  dealId: string,
  body: DealStageBody,
  viewer: Viewer,
): Promise<MoveResult> {
  const result = await saveStageMove(dealId, body, viewer);
  // An approved grant confirms the company's seats (confirmHrdcSeats), maybe
  // in several classes, so every class with automatic emails is looked at.
  if (result.kind === "ok" && result.deal.stage !== "lost")
    await emailConfirmedSeat();
  return result;
}

async function saveStageMove(
  dealId: string,
  body: DealStageBody,
  viewer: Viewer,
): Promise<MoveResult> {
  // Finance writes one board only, so the real check needs the deal (below).
  if (!canWriteDealIn(viewer, "corporate")) return { kind: "forbidden" };
  if (!isUuid(dealId)) return { kind: "not_found" };

  return withTransaction(async (): Promise<MoveResult> => {
    const sql = db();
    const [deal] = await sql`
      SELECT id, pipeline, stage, person_id, owner_user_id, company_id, headcount,
             funding_type, hrdc_grant_ref, won_at, lost_at, lost_reason_id,
             hrdc_approval_date::text AS hrdc_approval_date,
             hrdc_deadline_date::text AS hrdc_deadline_date,
             hrdc_jd14_at::text AS jd14_at, hrdc_claimed_at::text AS claimed_at
      FROM deal WHERE id = ${dealId} AND deleted_at IS NULL
      FOR UPDATE`;
    if (!deal) return { kind: "not_found" };
    if (!canWriteDealIn(viewer, deal.pipeline)) return { kind: "forbidden" };

    const toStage = body.toStage;
    const reasonId =
      toStage === "lost" && body.lostReasonId && isUuid(body.lostReasonId)
        ? body.lostReasonId
        : null;
    const [reason] = reasonId
      ? await sql`SELECT id, code, label_en, is_active FROM lost_reason WHERE id = ${reasonId}`
      : [];

    // §12.5 (v1.6): a won deal with live money stays won, so revenue and the
    // board agree. Checked after invalid_stage, before the other rules.
    const leavingWon =
      deal.stage === "won" &&
      toStage !== "won" &&
      (
        STAGES[deal.pipeline as keyof typeof STAGES] as readonly string[]
      ).includes(toStage);
    if (leavingWon && (await hasLivePayment(dealId)))
      return { kind: "deal_has_payment" };

    // Into or out of Money in. Before the missing fields: filling them in
    // wouldn't help this person.
    if (
      deal.pipeline === "corporate" &&
      (toStage === "won") !== (deal.stage === "won") &&
      !canConfirmHrdcMoney(viewer)
    )
      return { kind: "rule", code: "finance_only", pipeline: "corporate" };

    const check = checkMove(
      {
        pipeline: deal.pipeline,
        stage: deal.stage,
        companyId: deal.company_id,
        headcount: deal.headcount,
        fundingType: deal.funding_type,
        hrdcGrantRef: deal.hrdc_grant_ref,
        hrdcApprovalDate: deal.hrdc_approval_date,
        hrdcDeadlineDate: deal.hrdc_deadline_date,
        jd14At: deal.jd14_at,
        claimedAt: deal.claimed_at,
      },
      toStage,
      reason ? { isActive: reason.is_active } : null,
    );
    if (!check.ok)
      return {
        kind: "rule",
        code: check.code,
        missing: check.missing,
        pipeline: deal.pipeline as Pipeline,
      };

    if (!check.noop) {
      // Lost also ends an unpaid company quotation, or is refused.
      if (toStage === "lost") {
        const busy = await cancelForLostDeal(dealId, viewer.id);
        if (busy) return { kind: "quotation_busy", message: busy };
      }
      // Server-set timestamps (§12.5); leaving won/lost clears them.
      const lostReasonId = toStage === "lost" ? reason.id : null;
      await sql`
        UPDATE deal SET
          stage = ${toStage},
          stage_changed_at = now(),
          won_at = ${toStage === "won" ? sql`now()` : sql`NULL`},
          lost_at = ${toStage === "lost" ? sql`now()` : sql`NULL`},
          lost_reason_id = ${lostReasonId}
        WHERE id = ${dealId}`;
      await sql`
        INSERT INTO deal_stage_history (deal_id, from_stage, to_stage, changed_by, created_by)
        VALUES (${dealId}, ${deal.stage}, ${toStage}, ${viewer.id}, ${viewer.id})`;
      // Spec §11.1: raised in the same transaction as the move.
      await raiseEvent(
        "DealStageChanged",
        dealId,
        { dealId, fromStage: deal.stage, toStage, byUserId: viewer.id },
        viewer.id,
      );
      await writeAudit({
        userId: viewer.id,
        action: "update",
        entity: "deal",
        entityId: dealId,
        before: {
          stage: deal.stage,
          won_at: deal.won_at,
          lost_at: deal.lost_at,
          lost_reason_id: deal.lost_reason_id,
        },
        after: { stage: toStage, lost_reason_id: lostReasonId },
      });
      if (waitsForGrant(toStage))
        await syncHrdcDeadlineTask(
          {
            id: deal.id,
            personId: deal.person_id,
            ownerUserId: deal.owner_user_id,
            pipeline: deal.pipeline,
            stage: toStage,
            fundingType: deal.funding_type,
            hrdcDeadlineDate: deal.hrdc_deadline_date,
            hrdcGrantRef: deal.hrdc_grant_ref,
          },
          viewer,
        );
      else if (waitsForGrant(deal.stage))
        await completeHrdcDeadlineTask(dealId, toStage, viewer);
      await confirmHrdcSeats(dealId, viewer.id);
    }

    const [row] = await sql`SELECT ${cardSql(sql)} WHERE d.id = ${dealId}`;
    const [lr] = await sql`
      SELECT lr.id, lr.code, lr.label_en FROM deal d
      JOIN lost_reason lr ON lr.id = d.lost_reason_id WHERE d.id = ${dealId}`;
    return {
      kind: "ok",
      deal: {
        ...toCard(row),
        lostReason: lr
          ? { id: lr.id, code: lr.code, labelEn: lr.label_en }
          : null,
      },
    };
  });
}

// Moves an open HRDC deal to the furthest stage its paperwork shows, so staff
// never move the card for it (22 Dec 2026, Zixuan): the email or a Grant ID is
// Quotation sent, an approval date is Grant approved, the JD14 is Claim.
// Stops at Claim: Money in is Finance's own tick. Called inside the
// transaction of the edit that filled something in.
export async function advanceHrdc(
  dealId: string,
  viewer: Viewer,
): Promise<void> {
  const [d] = await db()`
    SELECT pipeline, stage, company_id, headcount, funding_type, hrdc_grant_ref,
           hrdc_approval_date::text AS approval, hrdc_jd14_at::text AS jd14_at,
           hrdc_email_sent_at
    FROM deal WHERE id = ${dealId}`;
  const path = ["new", "quotation_sent", "approved", "claim"];
  const at = path.indexOf(d.stage);
  if (d.pipeline !== "corporate" || at < 0) return;
  const shown = d.jd14_at
    ? 3
    : d.approval
      ? 2
      : d.hrdc_email_sent_at || d.hrdc_grant_ref
        ? 1
        : 0;
  const next = path.slice(at + 1, shown + 1).findLast(
    (stage) =>
      checkMove(
        {
          pipeline: d.pipeline,
          stage: d.stage,
          companyId: d.company_id,
          headcount: d.headcount,
          fundingType: d.funding_type,
          hrdcGrantRef: d.hrdc_grant_ref,
          hrdcApprovalDate: d.approval,
          hrdcDeadlineDate: null,
          jd14At: d.jd14_at,
          claimedAt: null,
        },
        stage,
        null,
      ).ok,
  );
  if (next) await moveDealStage(dealId, { toStage: next }, viewer);
}

// Puts an open deal on the other board, in New: its funding changed to or from
// HRDC (22 Dec 2026). Called by updateDeal inside its transaction, with the
// deal locked and the rules already checked. One statement, because the 042
// CHECK ties the stage to the pipeline.
export async function switchBoard(
  dealId: string,
  to: Pipeline,
  viewer: Viewer,
): Promise<void> {
  const sql = db();
  const [before] = await sql`
    SELECT pipeline, stage, headcount FROM deal WHERE id = ${dealId}`;
  const headcount =
    to === "corporate" ? (before.headcount ?? 1) : before.headcount;
  await sql`
    UPDATE deal SET pipeline = ${to}, stage = 'new', headcount = ${headcount},
                    stage_changed_at = now()
    WHERE id = ${dealId}`;
  if (before.stage !== "new") {
    await sql`
      INSERT INTO deal_stage_history (deal_id, from_stage, to_stage, changed_by, created_by)
      VALUES (${dealId}, ${before.stage}, 'new', ${viewer.id}, ${viewer.id})`;
    await raiseEvent(
      "DealStageChanged",
      dealId,
      {
        dealId,
        fromStage: before.stage,
        toStage: "new",
        byUserId: viewer.id,
      },
      viewer.id,
    );
  }
  await writeAudit({
    userId: viewer.id,
    action: "update",
    entity: "deal",
    entityId: dealId,
    before: { ...before },
    after: { pipeline: to, stage: "new", headcount },
  });
}

// A payment on the deal, directly or through its enrolments, that isn't
// failed or fully refunded. Pending counts: it can still be paid ("refund
// or cancel the payment first").
export async function hasLivePayment(dealId: string): Promise<boolean> {
  const [row] = await db()`
    SELECT 1 FROM payment pay
    LEFT JOIN enrolment e ON e.id = pay.enrolment_id
    WHERE (pay.deal_id = ${dealId} OR e.deal_id = ${dealId})
      AND pay.status NOT IN ('failed', 'refunded')
    LIMIT 1`;
  return Boolean(row);
}
