import { notFound } from "next/navigation";
import { DateField } from "@/components/date-field";
import { getCurrentUser } from "@/lib/auth/current-user";
import { permissionFor } from "@/lib/auth/permissions";
import { formatDate } from "@/lib/format/date";
import { sumMyr } from "@/lib/format/money";
import {
  campaignRows,
  earliestMetaTouchpoint,
  leadsPerWeek,
  paidInRange,
  revenuePerCampaign,
  signupsPerCampaign,
  sourceRows,
  whatsappOptinRows,
} from "@/lib/reports/ads";
import {
  fundingBreakdowns,
  fundingSplit,
  priceAgainstHrdcShare,
  priceShareFromFunding,
} from "@/lib/reports/funding";
import { fundingFromLms } from "@/lib/reports/lms-funding";
import { adSpendRows } from "@/lib/reports/ad-spend";
import { TabStrip } from "@/components/tab-strip";
import {
  mondayOf,
  weekAfter,
  weekBefore,
  weeklySummary,
  weekQuery,
} from "@/lib/reports/weekly";
import { CLASS_SIZES, SIZE_LABEL, SIZE_NOTE } from "@/lib/reports/class-size";
import {
  byCampaign,
  efficiencyPoints,
  rankAds,
  roasRows,
  spendByObjective,
  type AdSpendRow,
  type CampaignRevenue,
  type ObjectiveSplit,
} from "@/lib/reports/spend";
import {
  adsReportQuerySchema,
  kualaLumpurDay,
  readAdsReportParams,
} from "@/lib/validation/report";
// The §9.0 panel error: a client component that retries the server render in
// place. Imported where it lives rather than moved, so Home stays untouched.
import { PanelError } from "../../dashboard/panel-kit";
import { SummaryTab } from "./summary-tab";
import { LeadsOverTimePanel } from "./panels/leads-over-time";
import { CampaignTable, SourceTable, WhatsappOptinTable } from "./tables";
import { campaignLabels } from "./panels/campaign-label";
import { EfficiencyMapPanel } from "./panels/efficiency-map";
import { FundingDonutsPanel } from "./panels/funding-donuts";
import { PriceHrdcPanel } from "./panels/price-hrdc";
import { RoasPanel } from "./panels/roas";
import { SpendSplitPanel } from "./panels/spend-split";
import { TopAdsPanel } from "./panels/top-ads";
import { WaitingPanel } from "./panels/waiting";
import { WhoPaysPanel } from "./panels/who-pays";
import {
  AdMatch,
  ByFirstTouchWeek,
  ByWeek,
  SignupPeople,
  SignupsByClass,
  SignupSources,
  SignupsPerAd,
  WeeklyCards,
} from "./panels/weekly-summary";

// Spec §9.18. The ads dashboard, in the app now that the BI tool is dropped
// (O67). Two panels are drawn from tables that exist; five name what they
// wait for, because §5 defers the ad tables and O30 blocks any return-on-spend
// figure. Read-only: nothing here writes.
const META_DEFINITION =
  "A Meta lead is anyone who came from a Facebook or Instagram ad: a Lead Ads form, a click-to-WhatsApp chat, or a link from an ad.";

// Each read loads on its own: one failing query leaves the rest of the report
// usable (§13), and the reason is logged rather than swallowed. The §9.0 Home
// panels do the same.
async function panel<T>(name: string, load: () => Promise<T>) {
  try {
    return { ok: true as const, data: await load() };
  } catch (err) {
    console.error(`[ads report] ${name} failed`, err);
    return { ok: false as const };
  }
}

export default async function AdsReportPage(props: PageProps<"/reports/ads">) {
  const user = await getCurrentUser();
  // O62: the §6 matrix has no Reports row, so Reports rides on person read
  // that is not the part_time assigned-only kind — the test §9.0 Home already
  // uses for its needs-attention panel. The service re-checks it.
  const person = user ? permissionFor(user, "person", "read") : null;
  if (!user || !person?.allowed || person.assignedOnly) notFound();

  // The URL is the query: a range can be shared, and a reload lands on the
  // same numbers because the server reads it too (§7).
  const searchParams = new URLSearchParams();
  for (const [key, value] of Object.entries(await props.searchParams))
    if (typeof value === "string") searchParams.set(key, value);

  // Two tabs (owner, 19 Nov): Weekly answers the weekly question on one
  // screen and is the default; Ad details is the full report as it was.
  const tab = searchParams.get("tab");
  if (tab === "weekly")
    return <WeeklyTab user={user} searchParams={searchParams} />;
  if (tab !== "details")
    return (
      <div className="flex flex-col gap-6">
        <Header active="summary" />
        <SummaryTab user={user} searchParams={searchParams} />
      </div>
    );

  const parsed = adsReportQuerySchema.safeParse(
    readAdsReportParams(searchParams),
  );

  // A bad range is refused with the filter still usable, never corrected into
  // a different range the viewer cannot see is different (§9.18).
  if (!parsed.success) {
    return (
      <Shell
        from={searchParams.get("filter[from]") ?? ""}
        to={searchParams.get("filter[to]") ?? ""}
        size={searchParams.get("filter[size]") ?? ""}
      >
        <p role="alert" className="text-danger text-sm">
          {parsed.error.issues[0]?.message ?? "That date range isn't valid."} No
          counts are shown.
        </p>
      </Shell>
    );
  }

  const query = parsed.data;
  const [
    earliest,
    funding,
    priceShare,
    signups,
    spend,
    lmsFunding,
    campaigns,
    sources,
    weekly,
    paid,
    paidTotal,
    optins,
    summary,
  ] = await Promise.all([
    panel("earliest touchpoint", () => earliestMetaTouchpoint(user)),
    panel("who pays", () => fundingSplit(user, query)),
    panel("price against HRDC share", () => priceAgainstHrdcShare(user, query)),
    panel("signups per campaign", () => signupsPerCampaign(user, query)),
    panel("ad spend", () => adSpendRows(user, query)),
    // Read whether or not the CRM has funding: which of the two the panel
    // shows is decided below, and a failing LMS must not take the screen down.
    panel("who pays, from the LMS", () => fundingFromLms(user, query)),
    // The lead side: who arrived, from which campaign, over which weeks.
    // 5,100 of these carry a campaign id once the SalesProcess import
    // lands, which is far more than the handful that go on to enrol.
    panel("leads by campaign", () => campaignRows(user, query)),
    panel("leads by source", () => sourceRows(user, query)),
    panel("leads per week", () => leadsPerWeek(user, query)),
    panel("revenue per campaign", () => revenuePerCampaign(user, query)),
    panel("paid in range", () => paidInRange(user, query)),
    panel("whatsapp opt-ins", () => whatsappOptinRows(user, query)),
    panel("weekly summary", () => weeklySummary(user, query)),
  ]);

  // The cost side of the report, from `meta_ad_insight` (migration 014). The
  // pull asks Meta for ad-level rows, so campaign totals are summed from
  // those rows and there is no second grain to double-count against.
  //
  // All of it is wrapped, because this arithmetic throws: `assertOneCurrency`
  // refuses to add two currencies (MixedCurrency), and one USD row would
  // otherwise take down every panel on the screen, including the ones that
  // never touch spend. There is no error.tsx under (crm) to catch it.
  const adSpend: AdSpendRow[] = spend.ok ? spend.data : [];

  // One name per campaign id for every panel and the table: what Meta calls
  // it now, else the name a lead carried. The table used to show the lead's
  // copy while the charts showed Meta's, so one campaign read as two
  // (browser check, 11 Nov). Labels are made once over all of them, so a
  // label two campaigns would share is told apart the same way everywhere.
  const displayFor = new Map<string, string>();
  for (const row of adSpend)
    displayFor.set(row.campaignName, row.displayName ?? row.campaignName);
  for (const s of signups.ok ? signups.data : [])
    if (!displayFor.has(s.campaignId))
      displayFor.set(s.campaignId, s.campaign ?? s.campaignId);
  for (const r of [
    ...(campaigns.ok ? campaigns.data.rows : []),
    ...(optins.ok ? optins.data.rows : []),
  ])
    if (r.campaignId && !displayFor.has(r.campaignId))
      displayFor.set(r.campaignId, r.campaign ?? r.campaignId);
  const named = (key: string) => displayFor.get(key) ?? key;
  // Labels are cosmetic. There is no error.tsx under (crm), so a bad name
  // here must not take the whole report down; each panel then cuts its own.
  let labelFor = new Map<string, string>();
  try {
    labelFor = campaignLabels(displayFor);
  } catch (err) {
    console.error("[ads report] campaign labels failed", err);
  }
  const labelled = (key: string) => labelFor.get(key);

  const cost = (() => {
    try {
      const campaignSpend = byCampaign(adSpend, "ad");

      // Revenue is SalesProcess and CRM payments credited to each buyer's
      // first campaign. Grant money is in neither, so `hrdc` is unknown
      // (null), not zero; the grant share of signups sits beside it instead.
      const hrdcShare = new Map(
        (signups.ok ? signups.data : []).map((s) => [
          s.campaignId,
          { hrdc: s.hrdcSignups, signups: s.signups },
        ]),
      );
      const campaignRevenue = new Map<string, CampaignRevenue>(
        (paid.ok ? paid.data : []).map((p) => [
          p.campaignId,
          {
            stripe: p.revenue,
            hrdc: null,
            orders: p.orders,
            hrdcShare: hrdcShare.get(p.campaignId),
          },
        ]),
      );

      return {
        campaignSpend,
        returns: roasRows(campaignSpend, campaignRevenue).map((r) => ({
          ...r,
          campaignId: r.campaign,
          campaign: named(r.campaign),
          label: labelled(r.campaign),
        })),
        allSpend: sumMyr([...campaignSpend.values()].map((s) => s.spend)),
        // The id stays beside the display name: rows are keyed on it, since
        // two campaigns can share a name.
        whatsappAds: rankAds(adSpend, "messages").map((r) => ({
          ...r,
          campaignId: r.campaign,
          campaign: named(r.campaign),
          label: labelled(r.campaign),
        })),
        conversionAds: rankAds(adSpend, "checkouts").map((r) => ({
          ...r,
          campaignId: r.campaign,
          campaign: named(r.campaign),
          label: labelled(r.campaign),
        })),
        spendSplit: spendByObjective(adSpend, "ad").map((r) => ({
          ...r,
          campaignId: r.campaign,
          campaign: named(r.campaign),
          label: labelled(r.campaign),
        })) as ObjectiveSplit[],
      };
    } catch (err) {
      console.error("[ads report] spend arithmetic failed", err);
      return null;
    }
  })();

  // Funding comes from the CRM when a deal records any, and from the LMS
  // while none does — one decision, so the rings and the bars can never
  // disagree about where their numbers came from. Both are ranged on the
  // report's own dates.
  // Funding comes from the CRM when a deal records any, and from the LMS
  // while none does. If the LMS read failed, the deal rows are not a
  // fallback: every seat in them reads as not-HRDC, which is a figure nobody
  // measured. The panel shows its error instead.
  const whoPays =
    funding.ok && funding.data.some((r) => r.hrdc > 0)
      ? { rows: funding.data, source: "deal" as const }
      : lmsFunding.ok && lmsFunding.data.length > 0
        ? { rows: lmsFunding.data, source: "lms" as const }
        : lmsFunding.ok && funding.ok
          ? { rows: funding.data, source: "deal" as const }
          : null;

  // The scatter follows the same decision as the rings and bars, or the
  // screen would show deal seats beside LMS seats and no label saying so.
  // When that decision is no source at all (the LMS read failed and no deal
  // records funding), the scatter shows its error too: falling back to the
  // deals would print 0% HRDC for every programme, a figure nobody measured.
  // The LMS rows carry the CRM price already, so this needs no second query.
  const priceScatter =
    whoPays === null
      ? { ok: false as const }
      : whoPays.source === "lms"
        ? { ok: true as const, data: priceShareFromFunding(whoPays.rows) }
        : priceShare;

  // The panels in the order the agreed dashboard sets them, so this screen and
  // that page can be read side by side.
  return (
    <Shell from={query.from} to={query.to} size={query.size ?? ""}>
      {query.size && (
        <p className="text-ink-muted text-sm">
          Showing {SIZE_NOTE[query.size]}. Seats, funding and signups count only
          these classes. Leads, revenue and ad spend are not split by class, so
          the lead, spend and return panels still cover every campaign.
        </p>
      )}

      {/* The owner's weekly numbers lead the page (18 Nov). One read, so
          the cards, the class rows and the weeks always agree. */}
      {summary.ok ? (
        <>
          <WeeklyCards summary={summary.data} />
          <SignupsByClass summary={summary.data} />
          <AdMatch summary={summary.data} />
          <SignupsPerAd summary={summary.data} />
          <ByWeek summary={summary.data} />
          <ByFirstTouchWeek summary={summary.data} />
        </>
      ) : (
        <PanelError what="the weekly summary" />
      )}

      {earliest.ok && earliest.data && (
        <p className="text-ink-muted text-sm">
          Attribution data starts {formatDate(earliest.data)}; a range reaching
          further back has nothing to count.
        </p>
      )}

      {/* A failed spend read shows the panel's error rather than an empty x
          axis, which would read as "no campaign spent anything". */}
      {signups.ok && spend.ok && cost ? (
        <EfficiencyMapPanel
          points={efficiencyPoints(
            // Both sides keyed on Meta's campaign id. A campaign that spent
            // and produced nothing still has a point; so does one that
            // produced signups with no spend recorded against it.
            cost.campaignSpend,
            new Map(
              signups.data.map((s) => [
                s.campaignId,
                { signups: s.signups, hrdcSignups: s.hrdcSignups },
              ]),
            ),
          ).map((p) => ({
            ...p,
            displayName: named(p.campaign),
            label: labelled(p.campaign),
          }))}
        />
      ) : (
        <PanelError what="spend against signups" />
      )}

      {priceScatter.ok ? (
        <PriceHrdcPanel rows={priceScatter.data} />
      ) : (
        <PanelError what="course price against HRDC share" />
      )}

      {cost && spend.ok && paid.ok ? (
        <RoasPanel
          rows={cost.returns}
          allSpend={cost.allSpend}
          paid={
            paidTotal.ok
              ? {
                  total: paidTotal.data,
                  credited: sumMyr(paid.data.map((p) => p.revenue)),
                }
              : null
          }
          hrdcUnread={!signups.ok}
        />
      ) : (
        <PanelError what="return on ad spend" />
      )}

      {cost && cost.whatsappAds.length > 0 ? (
        <TopAdsPanel
          title="Top click-to-WhatsApp ads"
          description="The ads that started the most conversations, with what one message cost and how often the ad was clicked."
          countLabel="Messages"
          costLabel="Cost per message"
          rows={cost.whatsappAds}
          emptyNote="No click-to-WhatsApp ad recorded a message in this date range."
        />
      ) : (
        <WaitingPanel
          title="Top click-to-WhatsApp ads"
          waitingFor="a click-to-WhatsApp ad that started a conversation in this date range"
        />
      )}

      {optins.ok ? (
        <WhatsappOptinTable
          table={{
            ...optins.data,
            rows: optins.data.rows.map((r) =>
              r.campaignId
                ? {
                    ...r,
                    campaign: named(r.campaignId),
                    label: labelled(r.campaignId),
                  }
                : r,
            ),
          }}
        />
      ) : (
        <PanelError what="WhatsApp opt-ins" />
      )}

      {cost && cost.conversionAds.length > 0 ? (
        <TopAdsPanel
          title="Top conversion ads"
          description="The ads that started the most checkouts, with what one started checkout cost and how often the ad was clicked. A started checkout is not a payment."
          countLabel="Checkouts started"
          costLabel="Cost per checkout"
          rows={cost.conversionAds}
          emptyNote="No conversion ad recorded a started checkout in this date range."
        />
      ) : (
        <WaitingPanel
          title="Top conversion ads"
          waitingFor="a conversion ad that started a checkout in this date range"
        />
      )}

      {/* The CRM's deals are the answer when any of them records funding.
          None do today, so the LMS stands in and both panels say so. The
          rings are the shape of it; the bars are programme by programme. */}
      {whoPays ? (
        <>
          <FundingDonutsPanel
            breakdowns={fundingBreakdowns(whoPays.rows)}
            source={whoPays.source}
          />
          <WhoPaysPanel rows={whoPays.rows} source={whoPays.source} />
        </>
      ) : (
        <PanelError what="the who-pays panel" />
      )}

      {cost && cost.spendSplit.length > 0 ? (
        <SpendSplitPanel rows={cost.spendSplit} />
      ) : (
        <WaitingPanel
          title="Where the spend went"
          waitingFor="recorded ad spend in this date range"
        />
      )}
      {weekly.ok ? (
        <LeadsOverTimePanel
          data={weekly.data}
          from={query.from}
          to={query.to}
        />
      ) : (
        <PanelError what="leads per week" />
      )}

      {campaigns.ok ? (
        <CampaignTable
          table={{
            ...campaigns.data,
            rows: campaigns.data.rows.map((r) =>
              r.campaignId
                ? {
                    ...r,
                    campaign: named(r.campaignId),
                    label: labelled(r.campaignId),
                  }
                : r,
            ),
          }}
          spend={spend.ok && cost ? cost.campaignSpend : null}
        />
      ) : (
        <PanelError what="leads by campaign" />
      )}

      {sources.ok ? (
        <SourceTable table={sources.data} />
      ) : (
        <PanelError what="leads by source" />
      )}
    </Shell>
  );
}

// A plain GET form: the two dates are the whole filter, so the browser can
// submit them into the URL without any client JavaScript.
function Shell({
  from,
  to,
  size,
  children,
}: {
  from: string;
  to: string;
  size: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-6">
      <Header active="details" />

      <form method="get" className="flex flex-wrap items-end gap-3">
        <input type="hidden" name="tab" value="details" />
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">From</span>
          <DateField name="filter[from]" defaultValue={from} className="w-40" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">To</span>
          <DateField name="filter[to]" defaultValue={to} className="w-40" />
        </label>
        {/* Size is a plain <select> inside the same GET form, so it shares
            the Apply button and lands in the URL beside the dates — the view
            stays shareable and needs no client JavaScript. */}
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">Class size</span>
          <SizeSelect size={size} />
        </label>

        <button
          type="submit"
          className="bg-primary focus-visible:outline-focus-ring text-on-blue rounded-md px-4 py-2.5 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          Apply
        </button>
      </form>

      <RangePresets size={size} />

      {children}

      {/* The footer used to say spend had not arrived yet. It has: the panels
          above are drawn from `meta_ad_insight`. What is still missing is
          said by the panel that misses it, not by a line under all of them. */}
    </div>
  );
}

// The popup is drawn by the browser, not by us: it takes the element's own
// background and colour scheme, so both are set here. Inheriting `.dark` is
// not enough — Chrome renders the option list light otherwise.
function SizeSelect({ size }: { size: string }) {
  return (
    <select
      name="filter[size]"
      defaultValue={size}
      aria-label="Class size"
      className="border-line bg-surface-raised text-ink focus-visible:outline-focus-ring rounded-md border px-3 py-2 focus-visible:outline-2"
      style={{ colorScheme: "dark" }}
    >
      <option value="">Every size</option>
      {CLASS_SIZES.map((s) => (
        <option key={s} value={s}>
          {SIZE_LABEL[s]}
        </option>
      ))}
    </select>
  );
}

const TABS = [
  { id: "summary", label: "Summary" },
  { id: "weekly", label: "Weekly" },
  { id: "details", label: "Ad details" },
] as const;

function Header({ active }: { active: (typeof TABS)[number]["id"] }) {
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <h1 className="text-xl font-semibold">Reports</h1>
        <p className="text-ink-muted text-sm">{META_DEFINITION}</p>
      </div>
      <TabStrip tabs={[...TABS]} active={active} label="Report views" />
    </>
  );
}

const weekTitle = (from: string, to: string) => {
  const f = (d: string, year: boolean) =>
    new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      ...(year ? { year: "numeric" } : {}),
      timeZone: "UTC",
    });
  return `${f(from, false)} – ${f(to, true)}`;
};

// The Weekly tab: one Monday-to-Sunday week (`?week=`, default the last full
// one), and only the weekly summary is read, so it loads on its own.
async function WeeklyTab({
  user,
  searchParams,
}: {
  user: NonNullable<Awaited<ReturnType<typeof getCurrentUser>>>;
  searchParams: URLSearchParams;
}) {
  const size = readAdsReportParams(searchParams).size ?? "";
  const today = kualaLumpurDay();
  const week = weekQuery(searchParams.get("week") ?? undefined, today);
  const thisMonday = mondayOf(today);
  const link = (monday: string) => {
    const p = new URLSearchParams({ tab: "weekly", week: monday });
    if (size) p.set("filter[size]", size);
    return `?${p}`;
  };

  const body = await (async () => {
    if (!week)
      return (
        <p role="alert" className="text-danger text-sm">
          That week isn&apos;t valid or hasn&apos;t started yet. No counts are
          shown.
        </p>
      );
    const query = adsReportQuerySchema.parse({
      ...week,
      size: size || undefined,
    });
    const summary = await panel("weekly summary", () =>
      weeklySummary(user, query),
    );
    if (!summary.ok) return <PanelError what="the weekly summary" />;
    return (
      <>
        <WeeklyCards summary={summary.data} week={{ current: week.current }} />
        <SignupsByClass summary={summary.data} compact />
        <SignupSources summary={summary.data} />
        <SignupPeople summary={summary.data} />
        <a href="?tab=details" className="text-primary text-sm hover:underline">
          Weekly trend, ad matching and campaign detail are under Ad details →
        </a>
      </>
    );
  })();

  const monday = week?.from ?? weekBefore(thisMonday);
  const navLink =
    "border-line hover:bg-surface-raised focus-visible:outline-focus-ring rounded-md border px-3 py-1.5 focus-visible:outline-2";
  return (
    <div className="flex flex-col gap-6">
      <Header active="weekly" />
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <nav aria-label="Weeks" className="flex items-center gap-2">
          <a href={link(weekBefore(monday))} className={navLink}>
            ‹ Previous week
          </a>
          <span className="px-1 font-semibold">
            {week ? weekTitle(week.from, week.to) : "—"}
          </span>
          {monday < thisMonday && (
            <a href={link(weekAfter(monday))} className={navLink}>
              Next week ›
            </a>
          )}
          {monday !== thisMonday && (
            <a href={link(thisMonday)} className={navLink}>
              This week so far
            </a>
          )}
        </nav>
        <form method="get" className="ml-auto flex items-center gap-2">
          <input type="hidden" name="tab" value="weekly" />
          {week && <input type="hidden" name="week" value={week.from} />}
          <SizeSelect size={size} />
          <button
            type="submit"
            className="border-line hover:bg-surface-raised rounded-md border px-3 py-1.5"
          >
            Apply
          </button>
        </form>
      </div>
      {size && (
        <p className="text-ink-muted text-sm">
          Showing {SIZE_NOTE[size as keyof typeof SIZE_NOTE]}. Signups count
          only these classes; ad spend still covers every campaign.
        </p>
      )}
      {body}
    </div>
  );
}

// Quick ranges for the weekly summary. Links, not buttons: each is just a
// URL, so it can be shared and works without client JavaScript. Weeks start
// on Monday, Kuala Lumpur time, as everywhere on this screen.
function RangePresets({ size }: { size: string }) {
  const today = kualaLumpurDay();
  const monday = mondayOf(today);
  const lastMonday = weekBefore(monday);
  const lastSunday = new Date(Date.parse(`${monday}T00:00:00Z`) - 86_400_000)
    .toISOString()
    .slice(0, 10);
  let eightWeeks = monday;
  for (let i = 0; i < 7; i++) eightWeeks = weekBefore(eightWeeks);
  const href = (from: string, to: string) => {
    const p = new URLSearchParams({
      tab: "details",
      "filter[from]": from,
      "filter[to]": to,
    });
    if (size) p.set("filter[size]", size);
    return `?${p}`;
  };
  const presets = [
    ["This week", href(monday, today)],
    ["Last week", href(lastMonday, lastSunday)],
    ["Last 8 weeks", href(eightWeeks, today)],
  ] as const;
  return (
    <nav aria-label="Quick ranges" className="flex flex-wrap gap-2 text-sm">
      {presets.map(([label, url]) => (
        <a
          key={label}
          href={url}
          className="border-line hover:bg-surface-raised focus-visible:outline-focus-ring rounded-md border px-3 py-1.5 focus-visible:outline-2"
        >
          {label}
        </a>
      ))}
    </nav>
  );
}
