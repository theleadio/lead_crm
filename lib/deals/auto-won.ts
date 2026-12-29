import { writeAudit } from "../audit.ts";
import { raiseEvent } from "../events/raise.ts";
import { db, withTransaction } from "../sql.ts";

// An open deal becomes Won by itself when its customer gets a paid or
// confirmed seat (Shawn, 27 Dec 2026: "Yes, automatic Won"). Before this, a
// deal moved only when staff dragged the card, so sales closed in WhatsApp and
// paid through checkout, the Google Sheet or a CRM entry never showed as Won.
//
// One sweep over the seats table covers every way a seat appears (checkout,
// Stripe, staff entry in the CRM, the 2-hourly sheet check). It runs in the
// 5-minute job BEFORE the ad-lead clock, so someone who already signed up is
// not marked "No response" in the same run. GitHub runs that job late, so a
// deal can move a few hours after the seat; a hand run of the job does it now.
//
// The rule:
//   - only open INDIVIDUAL deals. HRDC company deals keep their own gated
//     stages and Finance's "Money in" tick.
//   - the seat is confirmed, onboarded, attended or completed (a reserved or
//     payment-pending seat is not paid), is not a refresher, internal, guest
//     or LEADERS Club seat, and its class is not free (RM 0).
//   - same course as the deal; a deal with no course matches any course.
//   - the seat is dated (sign-up date, else creation) after the deal started,
//     or it is linked to the deal.
//   - the seat was touched on or after AUTO_WON_SINCE, so nothing old moves
//     when this goes live. Old deals are counted by a read-only file and left
//     for Shawn.
//   - one clear deal only: when two open deals of the person fit the same
//     seat, both are left for staff.
//   - Lost deals are never reopened here, including the ones the ad-lead job
//     closed as "No response".
// A won deal's open follow-up tasks are withdrawn. No payment, enrolment or
// seat is written, no message is sent, and no Meta purchase is raised: a deal
// stage never triggers those. The history row has no user (automatic) and the
// audit row says "auto_won".

export const AUTO_WON_SINCE_DEFAULT = "2026-12-28T00:00:00+08:00";

export async function sweepAutoWon(
  sinceRaw: string | undefined = process.env.AUTO_WON_SINCE,
  // One person only: the check made right after their payment or seat.
  onlyPersonId?: string,
): Promise<number> {
  const since = new Date(sinceRaw || AUTO_WON_SINCE_DEFAULT);
  if (Number.isNaN(since.getTime())) return 0;
  const sql = db();
  const pairs = await sql`
    WITH seat AS (
      SELECT e.id AS seat_id, e.person_id, e.deal_id AS seat_deal_id,
             cl.course_id, coalesce(e.signed_up_at, e.created_at) AS dated,
             e.booker_person_id, e.price_paid_myr
      FROM enrolment e JOIN class cl ON cl.id = e.class_id
      WHERE e.status IN ('confirmed', 'onboarded', 'attended', 'completed')
        AND coalesce(e.funding_type, '') NOT IN
            ('refresher', 'internal', 'guest', 'leaders_club')
        AND coalesce(cl.price_myr, 1) <> 0
        AND e.updated_at >= ${since}
        AND (${onlyPersonId ?? null}::uuid IS NULL OR e.person_id = ${onlyPersonId ?? null}::uuid)),
    fit AS (
      SELECT d.id AS deal_id, s.seat_id,
             count(*) OVER (PARTITION BY s.seat_id) AS deals_for_seat
      FROM deal d
      JOIN seat s ON s.person_id = d.person_id
        -- a company's contact person who paid for others and is not coming
        OR (s.seat_deal_id = d.id AND s.booker_person_id = d.person_id
            AND s.price_paid_myr > 0)
      WHERE d.deleted_at IS NULL AND d.pipeline = 'individual'
        AND d.stage NOT IN ('won', 'lost')
        AND (s.seat_deal_id = d.id OR s.dated >= d.created_at)
        AND (coalesce(d.course_id, (SELECT c2.course_id FROM class c2 WHERE c2.id = d.class_id)) IS NULL
             OR coalesce(d.course_id, (SELECT c2.course_id FROM class c2 WHERE c2.id = d.class_id)) = s.course_id))
    SELECT DISTINCT deal_id FROM fit WHERE deals_for_seat = 1
    LIMIT 200`;
  let won = 0;
  for (const r of pairs) {
    const done = await withTransaction(async () => {
      const s = db();
      const [d] = await s`
        SELECT stage FROM deal WHERE id = ${r.deal_id} FOR UPDATE`;
      if (!d || d.stage === "won" || d.stage === "lost") return false;
      await s`
        UPDATE deal SET stage = 'won', stage_changed_at = now(), won_at = now(),
                        lost_at = NULL, lost_reason_id = NULL
        WHERE id = ${r.deal_id}`;
      await s`
        INSERT INTO deal_stage_history (deal_id, from_stage, to_stage)
        VALUES (${r.deal_id}, ${d.stage}, 'won')`;
      await raiseEvent(
        "DealStageChanged",
        r.deal_id as string,
        {
          dealId: r.deal_id as string,
          fromStage: d.stage as string,
          toStage: "won",
          byUserId: null,
        },
        null,
      );
      await writeAudit({
        userId: null,
        action: "update",
        entity: "deal",
        entityId: r.deal_id as string,
        before: { stage: d.stage },
        after: { stage: "won", by: "auto_won" },
      });
      // Follow-ups are no longer needed (done + withdrawn, as the HRDC rule).
      const tasks = await s`
        UPDATE task SET done_at = now(), is_cancelled = true
        WHERE deal_id = ${r.deal_id} AND done_at IS NULL AND NOT is_cancelled
        RETURNING id`;
      for (const t of tasks)
        await writeAudit({
          userId: null,
          action: "update",
          entity: "task",
          entityId: t.id as string,
          before: { open: true },
          after: { withdrawn: true, by: "auto_won" },
        });
      return true;
    });
    if (done) won++;
  }
  return won;
}

// The same check for one person's seat, made right after a payment or a
// confirmation is saved, so the deal does not wait for the job. The job stays
// as the backup. It runs AFTER the payment is saved and can never undo or
// block it: any failure is swallowed here (in its own savepoint, so a failed
// query cannot poison a transaction this runs inside). The log line carries
// the error message only, never a name.
export async function autoWonForEnrolment(enrolmentId: string): Promise<void> {
  try {
    await withTransaction(async () => {
      const [e] = await db()`
        SELECT person_id FROM enrolment WHERE id = ${enrolmentId}`;
      if (e) await sweepAutoWon(undefined, e.person_id as string);
    });
  } catch (err) {
    console.error(
      `auto-won (after save): ${err instanceof Error ? err.message.slice(0, 120) : "failed"}`,
    );
  }
}
