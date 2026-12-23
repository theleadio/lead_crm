import { permissionFor, type Viewer } from "../auth/permissions.ts";
import { isUuid } from "../people/service.ts";
import {
  campaignMapSql,
  firstCampaignSql,
  requireReportReader,
} from "../reports/ads.ts";
import { costPer } from "../reports/spend.ts";
import { db } from "../sql.ts";
import { SOLD_STATUSES, seatTakenSql } from "./seats.ts";

export type ClassProfit = {
  // Null when prices are missing and no other seat brought money.
  salesMyr: string | null;
  // What the payment records hold for this class, net of refunds.
  paymentsMyr: string;
  // Null when no Meta campaign linked to the class has any spend.
  adSpendMyr: string | null;
  // Sales minus ad spend. Null with the sales, and null when it is below zero
  // while prices are missing: that may be a gap in the records, not a loss.
  profitMyr: string | null;
  paidSeats: number;
  // Paid seats with neither a payment nor a price, so missing from the sales.
  // The sales and the profit are then "at least".
  unpricedSeats: number;
  // LEADER Club seats counted as RM0.
  leadersClubSeats: number;
  waiting: number;
  costPerMetaSignupMyr: string | null;
};

// The same readers as /reports/ads.
export function canReadClassProfit(viewer: Viewer): boolean {
  const { allowed, assignedOnly } = permissionFor(viewer, "person", "read");
  return allowed && !assignedOnly;
}

// What one class sold and what its ads cost, over the class's whole life.
// A paid seat counts the price recorded on it, less refunds, and its payment
// only when it has no price: one payment can cover several people's seats, and
// most seats have no payment record at all (HRDC, or paid through SalesProcess,
// which names no class). A cancelled seat counts only the money kept. A
// transferred seat counts nothing here: its price moved with it.
export async function classProfit(
  classId: string,
  viewer: Viewer,
): Promise<ClassProfit | null> {
  requireReportReader(viewer);
  if (!isUuid(classId)) return null;
  const sql = db();
  const account = process.env.META_AD_ACCOUNT_ID?.trim().replace(/^act_/, "");
  const [[seats], [ads]] = await Promise.all([
    sql`
      WITH ${campaignMapSql(sql)},
      ${firstCampaignSql(sql)},
      seat AS (
        SELECT e.person_id, e.created_at, pay.net, pay.refunded,
               e.status IN ${sql(SOLD_STATUSES as readonly string[])} AS paid,
               e.status IN ('reserved', 'payment_pending')
                 AND ${seatTakenSql(sql)} AS waiting,
               e.funding_type,
               CASE
                 WHEN e.price_paid_myr IS NOT NULL THEN e.price_paid_myr
                 WHEN pay.net IS NOT NULL THEN NULL
                 -- Never charged for this class: nothing is missing. A LEADER
                 -- Club member pays yearly, for no single class. A refresher
                 -- with no price stays unknown (Zixuan, 23 Dec 2026).
                 WHEN e.funding_type IN ('internal', 'guest', 'leaders_club')
                   OR coalesce(k.price_myr, co.list_price_myr) = 0 THEN 0
                 -- An HRDC seat with no price of its own: the deal's fee each.
                 WHEN d.funding_type = 'hrdc' AND d.headcount > 0
                   THEN round(d.amount_myr / d.headcount, 2)
               END AS price
        FROM enrolment e
        JOIN class k ON k.id = e.class_id
        JOIN course co ON co.id = k.course_id
        LEFT JOIN deal d ON d.id = e.deal_id AND d.deleted_at IS NULL
        LEFT JOIN LATERAL (
          SELECT sum(pn.net_myr) AS net, sum(pn.refunded_amount_myr) AS refunded
          FROM payment_net pn
          WHERE pn.enrolment_id = e.id
        ) pay ON true
        WHERE e.class_id = ${classId} AND e.status <> 'transferred'
      )
      SELECT coalesce(sum(s.net), 0)::numeric(14, 2)::text AS payments,
             -- A refund on a payment shared by several seats may be for one of
             -- the others, so a seat keeps its price while the money left covers it.
             coalesce(sum(CASE WHEN s.paid AND s.price IS NOT NULL
                               THEN greatest(s.price - coalesce(s.refunded, 0),
                                             least(s.price, coalesce(s.net, 0)))
                               ELSE s.net END), 0)::numeric(14, 2)::text AS sales,
             count(*) FILTER (WHERE s.paid AND s.funding_type = 'leaders_club'
                                AND s.price = 0)::int AS leaders_club,
             count(*) FILTER (WHERE s.paid)::int AS paid_seats,
             count(*) FILTER (WHERE s.paid AND s.net IS NULL AND s.price IS NULL)
               ::int AS unpriced,
             count(*) FILTER (WHERE s.waiting)::int AS waiting,
             count(DISTINCT s.person_id) FILTER (
               WHERE s.paid AND f.occurred_at <= s.created_at)::int AS meta
      FROM seat s
      -- Only people this class's own campaigns found: its spend is theirs.
      LEFT JOIN first_touch f ON f.person_id = s.person_id
        AND f.campaign_id IN (SELECT meta_campaign_id FROM class_meta_campaign
                              WHERE class_id = ${classId})`,
    sql`
      SELECT sum(m.spend)::numeric(14, 2)::text AS spend,
             bool_and(m.currency = 'MYR') AS all_myr
      FROM meta_ad_insight m
      JOIN class_meta_campaign l ON l.meta_campaign_id = m.campaign_id
      WHERE l.class_id = ${classId}
        ${account ? sql`AND m.account_id = ${account}` : sql``}`,
  ]);
  if (ads.all_myr === false) throw new Error("Ad spend is not all in MYR");

  const adSpendMyr = ads.spend as string | null;
  const total = seats.sales as string;
  const nothingKnown = seats.unpriced > 0 && Number(total) === 0;
  const salesMyr = nothingKnown ? null : total;
  const profit = Number(total) - Number(adSpendMyr ?? 0);
  return {
    salesMyr,
    paymentsMyr: seats.payments,
    adSpendMyr,
    profitMyr:
      nothingKnown || (seats.unpriced > 0 && profit < 0)
        ? null
        : profit.toFixed(2),
    paidSeats: seats.paid_seats,
    unpricedSeats: seats.unpriced,
    leadersClubSeats: seats.leaders_club,
    waiting: seats.waiting,
    costPerMetaSignupMyr: costPer(adSpendMyr ?? "0", seats.meta),
  };
}
