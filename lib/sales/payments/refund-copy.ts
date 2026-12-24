// Stripe refunds that the SalesProcess payment table does not know (24 Dec 2026).
// SalesProcess records some refunds only in Stripe (for example a partial
// refund of RM100 on one RM734.40 charge). Reports subtract
// `salesprocess_payment.refunded_myr`, so a refund missing there is counted as
// revenue. A Stripe charge made by SalesProcess carries the SalesProcess order
// id in its metadata (key `orderId`); that ties it to a table row exactly.
//
// Rules: only RAISE a refund, never lower one; only live, MYR, succeeded or
// partially refunded rows; the charge amount must equal the row amount; an
// order that has several rows (a failed try and the paid one) uses the paid row.

export type RefundCharge = {
  id: string;
  amount: number; // cents
  amount_refunded: number; // cents
  currency: string;
  status: string;
  paid: boolean;
  metadata?: Record<string, string>;
};

export type SpRow = {
  id: string;
  order_id: string | null;
  status: string;
  amount_myr: number;
  refunded_myr: number;
  currency: string;
  live_mode: boolean;
};

export type RefundPlan = {
  charge: string;
  action: "raise" | "same" | "skip";
  reason: string;
  rowId?: string;
  refunded?: number;
  status?: "partially_refunded" | "refunded";
};

const cents = (n: number) => Math.round(n * 100);

export function planRefundCopies(
  charges: RefundCharge[],
  rows: SpRow[],
): RefundPlan[] {
  const byOrder = new Map<string, SpRow[]>();
  for (const r of rows) {
    if (!r.order_id) continue;
    const list = byOrder.get(r.order_id) ?? [];
    list.push(r);
    byOrder.set(r.order_id, list);
  }
  const plans: RefundPlan[] = [];
  for (const c of charges) {
    if (!c.paid || c.amount_refunded <= 0) continue;
    const tail = c.id.slice(-8);
    const orderId = c.metadata?.orderId;
    if (c.currency.toLowerCase() !== "myr")
      plans.push({ charge: tail, action: "skip", reason: "not MYR" });
    else if (!orderId)
      plans.push({
        charge: tail,
        action: "skip",
        reason: "no SalesProcess order id in the charge",
      });
    else {
      const paid = (byOrder.get(orderId) ?? []).filter(
        (r) =>
          r.live_mode &&
          r.currency === "MYR" &&
          ["succeeded", "partially_refunded", "refunded"].includes(r.status) &&
          cents(r.amount_myr) === c.amount,
      );
      if (paid.length !== 1)
        plans.push({
          charge: tail,
          action: "skip",
          reason:
            paid.length === 0
              ? "no matching table row"
              : "more than one matching table row",
        });
      else {
        const row = paid[0];
        const refunded = Math.min(c.amount_refunded, c.amount) / 100;
        if (cents(row.refunded_myr) >= cents(refunded))
          plans.push({
            charge: tail,
            action: "same",
            reason: "table already has this refund or more",
            rowId: row.id,
            refunded: row.refunded_myr,
          });
        else
          plans.push({
            charge: tail,
            action: "raise",
            reason: `table ${row.refunded_myr.toFixed(2)} -> Stripe ${refunded.toFixed(2)}`,
            rowId: row.id,
            refunded,
            status:
              cents(refunded) >= c.amount ? "refunded" : "partially_refunded",
          });
      }
    }
  }
  return plans;
}
