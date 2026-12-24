import { writeAudit } from "../audit.ts";
import { raiseEvent } from "../events/raise.ts";
import { db } from "../sql.ts";
import { CORPORATE_GATED_STAGES } from "./stage-rules.ts";

// Once HRD Corp approves the grant, the company's seats on the deal are
// confirmed (Zixuan, 24 Dec 2026). Does nothing before that. A waiting seat
// already holds its place, so there is no seat check. One way: a confirmed
// seat can't go back to waiting, so moving the deal back leaves it. Runs
// inside the caller's transaction.
export async function confirmHrdcSeats(
  dealId: string,
  userId: string,
): Promise<void> {
  const seats = await db()`
    UPDATE enrolment e SET status = 'confirmed'
    FROM deal d, person p
    WHERE d.id = ${dealId} AND d.pipeline = 'corporate'
      AND d.stage = ANY(${CORPORATE_GATED_STAGES})
      AND e.deal_id = d.id AND p.id = e.person_id
      AND e.status = 'payment_pending' AND e.payer_type = 'company'
    RETURNING e.id, e.person_id, e.class_id, p.preferred_language`;
  for (const s of seats) {
    await raiseEvent(
      "EnrolmentConfirmed",
      s.id,
      {
        enrolmentId: s.id,
        personId: s.person_id,
        classId: s.class_id,
        language: s.preferred_language,
      },
      userId,
    );
    await writeAudit({
      userId,
      action: "update",
      entity: "enrolment",
      entityId: s.id,
      before: { status: "payment_pending" },
      after: { status: "confirmed", dealId },
    });
  }
}
