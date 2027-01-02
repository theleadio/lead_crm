import type { Viewer } from "../auth/permissions.ts";
import { adSpendRows } from "../reports/ad-spend.ts";
import { previousPeriod } from "../reports/ads-overview.ts";
import {
  dailyRevenue,
  paidInRange,
  requireReportReader,
  revenuePerCampaign,
  signupsPerCampaign,
} from "../reports/ads.ts";
import {
  byDay,
  costPer,
  headlineFigures,
  roas,
  type AdSpendRow,
} from "../reports/spend.ts";
import { weeklySummary } from "../reports/weekly.ts";
import { sumMyr } from "../format/money.ts";
import { db } from "../sql.ts";
import type { AdsReportQuery } from "../validation/report.ts";

// What a staff member's own Claude may read: the same figures as Reports > Ads,
// from the same functions, so a report Claude writes and the CRM screen agree.
// Totals only. No customer's name or contact detail may ever be returned here
// (weeklySummary carries names; they are left behind on purpose).

const ROWS = 100;

const round = (n: number | null, places = 2) =>
  n === null ? null : Number(n.toFixed(places));
const percent = (n: number | null) => round(n === null ? null : n * 100);

const adFigures = (rows: AdSpendRow[]) => {
  const f = headlineFigures(rows);
  return {
    spend_myr: f.spend,
    impressions: f.impressions,
    link_clicks: f.linkClicks,
    link_ctr_percent: percent(f.linkCtr),
    whatsapp_chats_started: f.messages,
    cost_per_whatsapp_chat_myr: f.costPerMessage,
    checkouts_started: f.checkouts,
    cost_per_checkout_started_myr: f.costPerCheckout,
  };
};

// Ad figures arrive once a day, so "no spend today" usually means "not in yet".
async function adDataStatus() {
  const account = process.env.META_AD_ACCOUNT_ID?.trim().replace(/^act_/, "");
  const sql = db();
  const [r] = await sql`
    SELECT to_char(max(day), 'YYYY-MM-DD') AS latest_day,
           to_char(max(synced_at) AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD HH24:MI') AS synced
    FROM meta_ad_insight
    ${account ? sql`WHERE account_id = ${account}` : sql``}`;
  return {
    latest_day_with_ad_data: r.latest_day as string | null,
    last_copied_from_meta_malaysia_time: r.synced as string | null,
    note: "Ad figures are copied from Meta about once a day, early morning Malaysia time. A day after latest_day_with_ad_data, or the day of the last copy itself, is missing or incomplete: say so, don't report it as zero. Sales and sign-ups are live.",
  };
}

const group = (rows: AdSpendRow[], by: (r: AdSpendRow) => string) => {
  const out = new Map<string, AdSpendRow[]>();
  for (const r of rows) out.set(by(r), [...(out.get(by(r)) ?? []), r]);
  return out;
};

async function period(viewer: Viewer, q: AdsReportQuery) {
  const [spend, days, summary] = await Promise.all([
    adSpendRows(viewer, q),
    dailyRevenue(viewer, q),
    weeklySummary(viewer, q),
  ]);
  const ads = adFigures(spend);
  const revenue = sumMyr(days.map((d) => d.revenue));
  return {
    spend,
    days,
    summary,
    totals: {
      from: q.from,
      to: q.to,
      ...ads,
      revenue_myr: revenue,
      orders: days.reduce((n, d) => n + d.orders, 0),
      revenue_divided_by_ad_spend: round(roas(revenue, ads.spend_myr)),
      paid_signups: summary.totals.signups,
      paid_signups_matched_to_an_ad: summary.totals.metaSignups,
      cost_per_signup_matched_to_an_ad_myr: costPer(
        ads.spend_myr,
        summary.totals.metaSignups,
      ),
      signups_waiting_for_payment: summary.totals.pending,
    },
  };
}

export async function adsAndSalesSummary(viewer: Viewer, q: AdsReportQuery) {
  requireReportReader(viewer);
  const now = await period(viewer, q);
  const before = await period(viewer, {
    ...previousPeriod(q.from, q.to),
    size: q.size,
  });
  const spendOn = new Map(byDay(now.spend).map((d) => [d.day, d.spend]));
  const paidOn = new Map(now.days.map((d) => [d.day, d]));
  return {
    totals: now.totals,
    period_before: before.totals,
    by_day: [...new Set([...spendOn.keys(), ...paidOn.keys()])]
      .sort()
      .map((day) => ({
        day,
        ad_spend_myr: spendOn.get(day) ?? null,
        revenue_myr: paidOn.get(day)?.revenue ?? "0.00",
        orders: paidOn.get(day)?.orders ?? 0,
      })),
    by_class: now.summary.classes.slice(0, ROWS).map((c) => ({
      class: c.name ?? "class not known",
      paid_signups: c.signups,
      hrdc_signups: c.hrdc,
      signups_matched_to_an_ad: c.meta,
      waiting_for_payment: c.pending,
      spend_of_linked_campaigns_myr: c.spend,
    })),
    paid_signups_by_source: now.summary.bySource,
    ad_data: await adDataStatus(),
    how_to_read: [
      "revenue_myr is money paid in the period after refunds, from ads or not. HRDC grant money is not in it.",
      "Only some sign-ups can be tied to an ad, so cost per matched sign-up reads higher than the true cost.",
      "A paid sign-up is one person in one class with a confirmed seat, counted on the day they signed up. Free classes are left out.",
      "period_before is the same number of days straight before the period.",
    ],
  };
}

export async function campaignPerformance(viewer: Viewer, q: AdsReportQuery) {
  requireReportReader(viewer);
  const [spend, signups, paid, total] = await Promise.all([
    adSpendRows(viewer, q),
    signupsPerCampaign(viewer, q),
    revenuePerCampaign(viewer, q),
    paidInRange(viewer, q),
  ]);
  const spendBy = group(spend, (r) => r.campaignName);
  const signupBy = new Map(signups.map((s) => [s.campaignId, s]));
  const paidBy = new Map(paid.map((p) => [p.campaignId, p]));
  const rows = [
    ...new Set([...spendBy.keys(), ...signupBy.keys(), ...paidBy.keys()]),
  ]
    .map((id) => {
      const own = spendBy.get(id) ?? [];
      const ads = adFigures(own);
      const revenue = sumMyr([paidBy.get(id)?.revenue ?? "0"]);
      const seats = signupBy.get(id)?.signups ?? 0;
      return {
        campaign_id: id,
        campaign: own.at(-1)?.displayName ?? signupBy.get(id)?.campaign ?? null,
        ...ads,
        signups: seats,
        hrdc_signups: signupBy.get(id)?.hrdcSignups ?? 0,
        cost_per_signup_myr: costPer(ads.spend_myr, seats),
        revenue_myr: revenue,
        orders: paidBy.get(id)?.orders ?? 0,
        revenue_divided_by_ad_spend: round(roas(revenue, ads.spend_myr)),
      };
    })
    .sort(
      (a, b) =>
        Number(b.spend_myr) - Number(a.spend_myr) ||
        Number(b.revenue_myr) - Number(a.revenue_myr),
    );
  return {
    from: q.from,
    to: q.to,
    campaigns: rows.slice(0, ROWS),
    campaigns_left_out: Math.max(0, rows.length - ROWS),
    revenue_tied_to_a_campaign_myr: sumMyr(paid.map((p) => p.revenue)),
    all_revenue_in_period_myr: total,
    ad_data: await adDataStatus(),
    how_to_read: [
      "Sign-ups and revenue go to the first Meta campaign that brought the person, even if they paid weeks later. Revenue with no known campaign is only in all_revenue_in_period_myr.",
      "signups here are seats held, including seats still waiting for payment, so they can be higher than paid_signups in the summary.",
      "HRDC grant money is not in revenue, so a campaign with many hrdc_signups earns more than it shows.",
      "These are the CRM's own figures. Ads Manager credits sales differently, so the two will not match.",
    ],
  };
}

export async function adPerformance(
  viewer: Viewer,
  q: AdsReportQuery,
  campaignId?: string,
) {
  requireReportReader(viewer);
  const [all, summary] = await Promise.all([
    adSpendRows(viewer, q),
    weeklySummary(viewer, q),
  ]);
  const signups = new Map(summary.ads.map((a) => [a.adId, a.signups]));
  const rows = [
    ...group(
      all.filter((r) => !campaignId || r.campaignName === campaignId),
      (r) => r.adId ?? "",
    ),
  ]
    .map(([id, own]) => ({
      ad_id: id,
      ad: own.at(-1)!.adName,
      campaign_id: own.at(-1)!.campaignName,
      campaign: own.at(-1)!.displayName ?? null,
      ...adFigures(own),
      // The summary lists the best 30 ads; one it dropped is unknown, not zero.
      paid_signups: signups.get(id) ?? (summary.adsDropped > 0 ? null : 0),
    }))
    .sort((a, b) => Number(b.spend_myr) - Number(a.spend_myr));
  return {
    from: q.from,
    to: q.to,
    ads: rows.slice(0, ROWS),
    ads_left_out: Math.max(0, rows.length - ROWS),
    ad_data: await adDataStatus(),
    how_to_read: [
      "paid_signups counts people whose first known ad was this one. null means not known, so don't report it as zero.",
      "Ads are listed by spend, biggest first. Revenue is known per campaign, not per ad.",
    ],
  };
}
