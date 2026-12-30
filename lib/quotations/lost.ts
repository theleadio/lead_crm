// What a company quotation lets go of when it ends: cancelled by staff, or its
// deal marked Lost. Kept apart so the deal stage writer can use it.
import { writeAudit } from "../audit.ts";
import { db } from "../sql.ts";

export const followUpKey = (id: string) => `quotation-follow-up:${id}:`;

// Withdrawn once there is something else to do: paid, a slip, changed, gone.
export async function closeFollowUp(quotationId: string) {
  await db()`
    UPDATE task SET done_at = now(), is_cancelled = true
    WHERE source_key LIKE ${followUpKey(quotationId) + "%"} AND done_at IS NULL`;
}

// Seats held by an unfinished online payment are let go; paid ones never here.
export async function freeSeats(quotationId: string) {
  await db()`
    UPDATE enrolment e SET status = 'cancelled'
    WHERE e.status IN ('reserved', 'payment_pending')
      AND e.id = ANY (
        SELECT unnest(enrolment_ids) FROM company_quotation
        WHERE id = ${quotationId})
      AND NOT EXISTS (SELECT 1 FROM payment pay
                      WHERE pay.enrolment_id = e.id
                        AND pay.status = 'succeeded')`;
}

// The unpaid quotations a Lost deal would cancel.
export async function openQuotations(dealId: string) {
  const found = await db()`
    SELECT q.id, q.status, coalesce(q.sent_number, q.bukku_quote_number) AS number,
           EXISTS (SELECT 1 FROM enrolment e
                   WHERE e.id = ANY (q.enrolment_ids)
                     AND e.status IN ('reserved', 'payment_pending')
                     AND e.seat_reserved_until > now()) AS holding
    FROM company_quotation q
    WHERE q.deal_id = ${dealId} AND q.status NOT IN ('paid', 'void')
    ORDER BY q.created_at
    FOR UPDATE OF q`;
  return found.map((r) => ({
    id: r.id as string,
    status: r.status as string,
    number: (r.number as string | null) ?? null,
    holding: r.holding as boolean,
  }));
}

// Marking the deal Lost cancels them (Shawn, 30 Dec 2026). Money that may be on
// its way stops it instead: returns why, and changes nothing. Call inside the
// stage move's transaction.
export async function cancelForLostDeal(
  dealId: string,
  userId: string,
): Promise<string | null> {
  const open = await openQuotations(dealId);
  if (open.some((q) => q.status === "slip_received"))
    return "A transfer slip has arrived on its company quotation. Check it first.";
  if (open.some((q) => q.holding))
    return "The company is paying online right now. Try again after its seat hold ends (up to 24 hours).";
  if (open.some((q) => q.status === "sending"))
    return "Its company quotation is being sent. Try again shortly.";
  for (const q of open) {
    await db()`
      UPDATE company_quotation
      SET status = 'void', updated_at = now(), version = version + 1
      WHERE id = ${q.id}`;
    await freeSeats(q.id);
    await closeFollowUp(q.id);
    await writeAudit({
      userId,
      action: "update",
      entity: "deal",
      entityId: dealId,
      before: { quotation: q.number, quotation_status: q.status },
      after: { quotation_status: "void", reason: "deal marked lost" },
    });
  }
  return null;
}
