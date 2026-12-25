import { DateField } from "@/components/date-field";
import type { getCurrentUser } from "@/lib/auth/current-user";
import { formatMoneyMyr } from "@/lib/format/money";
import { adSpendRows } from "@/lib/reports/ad-spend";
import {
  changePct,
  daysBetween,
  lastMonths,
  perDay,
  perMonth,
  PERIODS,
  periodRange,
  previousPeriod,
  readWindows,
  sumBetween,
} from "@/lib/reports/ads-overview";
import { dailyRevenue } from "@/lib/reports/ads";
import { fundingFromLms } from "@/lib/reports/lms-funding";
import { byCampaign, byDay, costPer } from "@/lib/reports/spend";
import { SOURCE_BUCKETS, weeklySummary } from "@/lib/reports/weekly";
import { adsReportQuerySchema, kualaLumpurDay } from "@/lib/validation/report";
import { PanelError } from "../../dashboard/panel-kit";
import { PanelCard } from "./panels/panel-card";
import { pct, SignupPeople, SOURCE_TEXT, Stat } from "./panels/weekly-summary";

// The Ads report as the owner laid it out (11 Dec, from his dashboard sketch):
// a period, six numbers, spend against revenue by day and by month, what each
// class cost, which campaigns took the money, who pays (HRDC or self), and
// where sign-ups came from. It replaces the old Weekly and Ad details tabs;
// the long technical report is still at `?view=full`. Read-only.

type User = NonNullable<Awaited<ReturnType<typeof getCurrentUser>>>;

const SPEND = "#e0a100";
const SALES = "#1f8a4c";
const HRDC = "#6b46c1";

const rm = (n: number) => formatMoneyMyr(n.toFixed(2));
const short = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
const long = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
const monthName = (m: string) =>
  new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-GB", {
    month: "short",
    year: "2-digit",
    timeZone: "UTC",
  });

async function safe<T>(name: string, load: () => Promise<T>) {
  try {
    return { ok: true as const, data: await load() };
  } catch (err) {
    console.error(`[ads overview] ${name} failed`, err);
    return { ok: false as const };
  }
}

function Change({
  now,
  before,
  goodWhenUp = true,
  neutral = false,
}: {
  now: number;
  before: number;
  goodWhenUp?: boolean;
  neutral?: boolean;
}) {
  const c = changePct(now, before);
  if (c === null) return <>no figure for the period before</>;
  const good = c >= 0 === goodWhenUp;
  return (
    <span className={neutral ? "" : good ? "text-success" : "text-danger"}>
      {c >= 0 ? "▲" : "▼"} {Math.abs(c)}% vs the period before
    </span>
  );
}

export async function AdsOverview({
  user,
  searchParams,
}: {
  user: User;
  searchParams: URLSearchParams;
}) {
  const today = kualaLumpurDay();
  const customFrom = searchParams.get("filter[from]");
  const customTo = searchParams.get("filter[to]");
  const custom =
    customFrom && customTo && customFrom <= customTo
      ? { id: "custom" as const, from: customFrom, to: customTo }
      : null;
  const period =
    custom ?? periodRange(searchParams.get("period") ?? "30d", today);
  const { from, to } = period;

  if (daysBetween(from, to) > 400)
    return (
      <Frame
        period={period}
        body={
          <p role="alert" className="text-danger text-sm">
            Pick a range of 400 days or fewer. No numbers are shown.
          </p>
        }
      />
    );

  const prev = previousPeriod(from, to);
  const months = lastMonths(today, 6);
  // Spend and revenue are read over the chosen period, the one before it and
  // the six-month chart, merged into the fewest reads of at most 400 days, so
  // the tiles, both charts and the comparison cannot disagree and an old
  // period is never cut short.
  const windows = readWindows([
    prev,
    { from, to },
    { from: `${months[0]}-01`, to: today },
  ]).map((w) => adsReportQuerySchema.parse(w));
  const range = adsReportQuerySchema.parse({ from, to });

  const [spendR, revenueR, summaryR, fundingR] = await Promise.all([
    safe("spend", async () =>
      (await Promise.all(windows.map((w) => adSpendRows(user, w)))).flat(),
    ),
    safe("revenue", async () =>
      (await Promise.all(windows.map((w) => dailyRevenue(user, w)))).flat(),
    ),
    safe("summary", () => weeklySummary(user, range)),
    safe("funding", () => fundingFromLms(user, range)),
  ]);

  const spendDays = spendR.ok
    ? byDay(spendR.data).map((d) => ({ day: d.day, value: Number(d.spend) }))
    : [];
  const revenueDays = revenueR.ok
    ? revenueR.data.map((d) => ({ day: d.day, value: Number(d.revenue) }))
    : [];
  const orderDays = revenueR.ok
    ? revenueR.data.map((d) => ({ day: d.day, value: d.orders }))
    : [];

  const spend = sumBetween(spendDays, from, to);
  const revenue = sumBetween(revenueDays, from, to);
  const orders = sumBetween(orderDays, from, to);
  const pSpend = sumBetween(spendDays, prev.from, prev.to);
  const pRevenue = sumBetween(revenueDays, prev.from, prev.to);
  const pOrders = sumBetween(orderDays, prev.from, prev.to);
  const roas = spend > 0 ? revenue / spend : null;
  const pRoas = pSpend > 0 ? pRevenue / pSpend : null;
  const s = summaryR.ok ? summaryR.data : null;

  const body = (
    <>
      {spendR.ok && revenueR.ok ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
          <Stat label="Ad spend" value={rm(spend)}>
            <Change now={spend} before={pSpend} neutral />
          </Stat>
          <Stat label="Revenue" value={rm(revenue)}>
            <Change now={revenue} before={pRevenue} />
            <br />
            Paid in this period, after refunds. HRDC grant money is not here.
          </Stat>
          <Stat
            label="ROAS"
            value={roas === null ? "—" : `${roas.toFixed(1)}x`}
          >
            {pRoas === null || roas === null ? (
              "Revenue ÷ ad spend"
            ) : (
              <Change now={roas} before={pRoas} />
            )}
          </Stat>
          <Stat label="Orders" value={orders}>
            <Change now={orders} before={pOrders} />
          </Stat>
          {s && (
            <>
              <Stat label="Sign-ups" value={s.totals.signups}>
                {s.totals.pending} waiting for payment
              </Stat>
              <Stat
                label="Cost per Meta sign-up"
                value={
                  s.totals.metaSignups > 0 && spend > 0
                    ? rm(spend / s.totals.metaSignups)
                    : "—"
                }
              >
                {s.totals.metaSignups} sign-ups matched to an ad (
                {pct(s.totals.metaSignups, s.totals.signups)})
              </Stat>
            </>
          )}
        </div>
      ) : (
        <PanelError what="spend and revenue" />
      )}
      {s && s.totals.signups > 0 && s.totals.metaSignups < s.totals.signups && (
        <p className="text-warning text-sm">
          Only {pct(s.totals.metaSignups, s.totals.signups)} of sign-ups can be
          tied to an ad, so cost per Meta sign-up reads higher than it really
          is.
        </p>
      )}

      {spendR.ok && revenueR.ok && (
        <>
          <PanelCard
            eyebrow="MONEY"
            title="Ad spend against revenue, by day"
            description="Revenue is on the day it was paid."
          >
            <Bars
              labels={perDay(spendDays, from, to).map((d) => d.day)}
              series={[
                {
                  name: "Ad spend",
                  color: SPEND,
                  values: perDay(spendDays, from, to).map((d) => d.value),
                },
                {
                  name: "Revenue",
                  color: SALES,
                  values: perDay(revenueDays, from, to).map((d) => d.value),
                },
              ]}
              label={(d) => short(d)}
            />
          </PanelCard>
          <PanelCard
            eyebrow="MONEY"
            title="Ad spend against revenue, by month"
            description="The last six months, whatever period is picked."
          >
            <Bars
              labels={months}
              series={[
                {
                  name: "Ad spend",
                  color: SPEND,
                  values: perMonth(spendDays, months),
                },
                {
                  name: "Revenue",
                  color: SALES,
                  values: perMonth(revenueDays, months),
                },
              ]}
              label={monthName}
            />
          </PanelCard>
        </>
      )}

      {s ? <ClassSpend summary={s} /> : <PanelError what="spend per class" />}

      {spendR.ok && <CampaignRank rows={spendR.data} from={from} to={to} />}

      {fundingR.ok ? (
        <WhoPays rows={fundingR.data} />
      ) : (
        <PanelError what="who pays" />
      )}

      {s && <Sources summary={s} />}
      {s && <SignupPeople summary={s} />}
    </>
  );
  return <Frame period={period} body={body} />;
}

function Frame({
  period,
  body,
}: {
  period: { id: string; from: string; to: string };
  body: React.ReactNode;
}) {
  const link =
    "border-line hover:bg-surface-raised rounded-md border px-3 py-1.5";
  const on = "bg-primary text-on-blue rounded-md px-3 py-1.5 font-semibold";
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1.5">
        <h1 className="text-xl font-semibold">Ads</h1>
        <p className="text-ink-muted text-sm">
          A Meta lead is anyone who came from a Facebook or Instagram ad: a Lead
          Ads form, a click-to-WhatsApp chat, or a link from an ad. Meta spend
          is synced daily at 03:00, so today&apos;s spend arrives tomorrow.
        </p>
      </div>
      <nav
        aria-label="Period"
        className="flex flex-wrap items-center gap-2 text-sm"
      >
        {PERIODS.map((p) => (
          <a
            key={p.id}
            href={`?period=${p.id}`}
            aria-current={p.id === period.id ? "page" : undefined}
            className={p.id === period.id ? on : link}
          >
            {p.label}
          </a>
        ))}
        <span className="text-ink-muted ml-2">
          {long(period.from)} – {long(period.to)}
        </span>
      </nav>
      <form method="get" className="flex flex-wrap items-end gap-3 text-sm">
        <label className="flex flex-col gap-1">
          <span className="text-ink-muted">From</span>
          <DateField
            name="filter[from]"
            defaultValue={period.from}
            className="w-40"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-ink-muted">To</span>
          <DateField
            name="filter[to]"
            defaultValue={period.to}
            className="w-40"
          />
        </label>
        <button type="submit" className={link}>
          Show these dates
        </button>
      </form>
      {body}
      <p className="text-ink-muted text-sm">
        <a href="?view=full" className="text-primary hover:underline">
          Open the full technical report
        </a>{" "}
        (campaign tables, funding rings, return on spend).
      </p>
    </div>
  );
}

// Server-drawn grouped bars: no chart library, one SVG.
function Bars({
  labels,
  series,
  label,
}: {
  labels: string[];
  series: { name: string; color: string; values: number[] }[];
  label: (l: string) => string;
}) {
  const W = 1000;
  const H = 220;
  const PL = 46;
  const PB = 26;
  const PT = 10;
  const n = labels.length;
  const gw = (W - PL - 6) / Math.max(n, 1);
  const max = Math.max(1, ...series.flatMap((x) => x.values)) * 1.08;
  const y = (v: number) => H - PB - ((H - PB - PT) * v) / max;
  const every = Math.max(1, Math.ceil(n / 14));
  const bw = (gw * 0.76) / series.length;
  return (
    <div className="flex flex-col gap-2">
      <div className="text-ink-muted flex gap-4 text-xs">
        {series.map((x) => (
          <span key={x.name} className="flex items-center gap-1.5">
            <i
              className="inline-block size-2.5 rounded-sm"
              style={{ background: x.color }}
            />
            {x.name}
          </span>
        ))}
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full"
        role="img"
        aria-label={series.map((x) => x.name).join(" against ")}
      >
        {[0, 1, 2, 3, 4].map((t) => (
          <g key={t}>
            <line
              x1={PL}
              x2={W - 6}
              y1={y((max * t) / 4)}
              y2={y((max * t) / 4)}
              stroke="currentColor"
              strokeOpacity="0.12"
            />
            <text
              x={PL - 6}
              y={y((max * t) / 4) + 4}
              textAnchor="end"
              fontSize="11"
              fill="currentColor"
              fillOpacity="0.6"
            >
              {Math.round((max * t) / 4 / 100) / 10}k
            </text>
          </g>
        ))}
        {labels.map((l, i) => (
          <g key={l}>
            {series.map((x, j) => (
              <rect
                key={x.name}
                x={PL + i * gw + gw * 0.12 + j * bw}
                y={y(x.values[i])}
                width={Math.max(bw - 1, 1)}
                height={H - PB - y(x.values[i])}
                fill={x.color}
                rx="2"
              >
                <title>{`${label(l)} · ${x.name} ${rm(x.values[i])}`}</title>
              </rect>
            ))}
            {i % every === 0 && (
              <text
                x={PL + i * gw + gw / 2}
                y={H - 8}
                textAnchor="middle"
                fontSize="11"
                fill="currentColor"
                fillOpacity="0.6"
              >
                {label(l)}
              </text>
            )}
          </g>
        ))}
      </svg>
    </div>
  );
}

// What each class cost and brought. The same class rows the old Weekly tab
// had, as bars, with the ads behind each class one click away.
function ClassSpend({
  summary,
}: {
  summary: Awaited<ReturnType<typeof weeklySummary>>;
}) {
  const rows = summary.classes;
  const max = Math.max(1, ...rows.map((c) => Number(c.spend ?? 0)));
  return (
    <PanelCard
      eyebrow="CLASSES"
      title="What each class cost and brought"
      description="Spend is from the Meta campaigns linked to the class. Sign-ups are paid seats; waiting means signed up, not paid yet."
    >
      {rows.length === 0 ? (
        <p className="text-ink-muted text-sm">
          Nobody signed up in this period.
        </p>
      ) : (
        <ul className="flex flex-col gap-1">
          {rows.map((c) => {
            const sp = Number(c.spend ?? 0);
            const ads = summary.ads.filter((a) => a.className === c.name);
            return (
              <li
                key={c.key}
                className="border-line border-t py-2 first:border-t-0"
              >
                <details>
                  <summary className="grid cursor-pointer grid-cols-[minmax(10rem,18rem)_1fr_auto] items-center gap-3 text-sm">
                    <span className="font-medium">
                      {c.name ?? "No class yet"}
                    </span>
                    <span
                      aria-hidden="true"
                      className="bg-surface-raised h-3 rounded-full"
                    >
                      <span
                        className="block h-3 rounded-full"
                        style={{
                          width: `${Math.round((sp / max) * 100)}%`,
                          background: SPEND,
                        }}
                      />
                    </span>
                    <span className="text-right tabular-nums">
                      <b>{sp > 0 ? rm(sp) : "no spend"}</b>
                    </span>
                  </summary>
                  <p className="text-ink-muted mt-1 text-xs">
                    {c.signups} sign-ups · {c.pending} waiting · {c.meta} from
                    Meta
                    {c.spend && c.meta > 0
                      ? ` · ${formatMoneyMyr(costPer(c.spend, c.meta) ?? "0")} per Meta sign-up`
                      : ""}
                    {c.signups > 0 ? ` · HRDC ${pct(c.hrdc, c.signups)}` : ""}
                  </p>
                  {ads.length > 0 && (
                    <ul className="text-ink-muted mt-1 flex flex-col gap-0.5 text-xs">
                      {ads.map((a) => (
                        <li key={a.adId}>
                          {a.adName}
                          {a.campaignName ? ` (${a.campaignName})` : ""} —{" "}
                          {formatMoneyMyr(a.spend)}, {a.signups} sign-ups
                        </li>
                      ))}
                    </ul>
                  )}
                </details>
              </li>
            );
          })}
          {summary.unlinkedSpend !== "0.00" && (
            <li className="text-ink-muted border-line border-t py-2 text-sm italic">
              Ads not linked to a class: {formatMoneyMyr(summary.unlinkedSpend)}
            </li>
          )}
        </ul>
      )}
    </PanelCard>
  );
}

function CampaignRank({
  rows,
  from,
  to,
}: {
  rows: Awaited<ReturnType<typeof adSpendRows>>;
  from: string;
  to: string;
}) {
  const inRange = rows.filter(
    (r) => r.metricDate >= from && r.metricDate <= to,
  );
  const names = new Map<string, string>();
  for (const r of inRange)
    names.set(r.campaignName, r.displayName ?? r.campaignName);
  const ranked = [...byCampaign(inRange, "ad")]
    .map(([k, v]) => ({ name: names.get(k) ?? k, spend: Number(v.spend) }))
    .filter((r) => r.spend > 0)
    .sort((a, b) => b.spend - a.spend);
  const total = ranked.reduce((n, r) => n + r.spend, 0);
  const shown = ranked.slice(0, 12);
  return (
    <PanelCard
      eyebrow="CAMPAIGNS"
      title="Which campaigns took the money"
      description={`${ranked.length} campaigns spent ${rm(total)} in this period, biggest first.`}
    >
      {shown.length === 0 ? (
        <p className="text-ink-muted text-sm">
          No spend recorded in this period.
        </p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {shown.map((r) => (
            <li
              key={r.name}
              className="grid grid-cols-[minmax(10rem,22rem)_1fr_11rem] items-center gap-3 text-sm"
            >
              <span className="truncate" title={r.name}>
                {r.name}
              </span>
              <span
                aria-hidden="true"
                className="bg-surface-raised h-3 rounded-full"
              >
                <span
                  className="block h-3 rounded-full"
                  style={{
                    width: `${Math.round((r.spend / shown[0].spend) * 100)}%`,
                    background: SPEND,
                  }}
                />
              </span>
              <span className="text-right tabular-nums">
                {rm(r.spend)} · {Math.round((r.spend / total) * 100)}%
              </span>
            </li>
          ))}
          {ranked.length > shown.length && (
            <li className="text-ink-muted text-xs">
              and {ranked.length - shown.length} smaller campaigns
            </li>
          )}
        </ul>
      )}
    </PanelCard>
  );
}

function WhoPays({
  rows,
}: {
  rows: Awaited<ReturnType<typeof fundingFromLms>>;
}) {
  return (
    <PanelCard
      eyebrow="WHO PAYS"
      title="HRDC against self-paid, by course"
      description="Paid seats in this period, by course. Funding is read from the LMS. Free classes are left out."
    >
      {rows.length === 0 ? (
        <p className="text-ink-muted text-sm">No seats in this period.</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {rows.map((r) => {
            const total = r.hrdc + r.notHrdc;
            const h = total > 0 ? Math.round((r.hrdc / total) * 100) : 0;
            return (
              <li
                key={`${r.course}-${r.language}`}
                className="grid grid-cols-[minmax(10rem,22rem)_1fr_9rem] items-center gap-3 text-sm"
              >
                <span className="truncate">
                  {r.course} ({r.language === "zh" ? "CN" : "EN"})
                </span>
                <span
                  aria-hidden="true"
                  className="flex h-3 overflow-hidden rounded-full"
                  style={{ background: SALES }}
                >
                  <span style={{ width: `${h}%`, background: HRDC }} />
                </span>
                <span className="text-right tabular-nums">
                  HRDC {r.hrdc} · self {r.notHrdc}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <p className="text-ink-muted flex gap-4 text-xs">
        <span>
          <i
            className="mr-1 inline-block size-2.5 rounded-sm"
            style={{ background: HRDC }}
          />
          HRDC
        </span>
        <span>
          <i
            className="mr-1 inline-block size-2.5 rounded-sm"
            style={{ background: SALES }}
          />
          Self-paid
        </span>
      </p>
    </PanelCard>
  );
}

function Sources({
  summary,
}: {
  summary: Awaited<ReturnType<typeof weeklySummary>>;
}) {
  const total = summary.totals.signups;
  const list = SOURCE_BUCKETS.map((b) => ({ b, n: summary.bySource[b] }))
    .filter((x) => x.n > 0)
    .sort((a, z) => z.n - a.n);
  const top = Math.max(1, ...list.map((x) => x.n));
  return (
    <PanelCard
      eyebrow="SIGN-UPS"
      title="Where sign-ups came from"
      description="By the last source the person had before signing up."
    >
      {list.length === 0 ? (
        <p className="text-ink-muted text-sm">Nothing to show yet.</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {list.map((x) => (
            <li
              key={x.b}
              className="grid grid-cols-[11rem_1fr_6rem] items-center gap-3 text-sm"
            >
              <span>{SOURCE_TEXT[x.b]}</span>
              <span
                aria-hidden="true"
                className="bg-surface-raised h-3 rounded-full"
              >
                <span
                  className="block h-3 rounded-full"
                  style={{
                    width: `${Math.round((x.n / top) * 100)}%`,
                    background: "var(--lead-blue)",
                  }}
                />
              </span>
              <span className="tabular-nums">
                {x.n} · {pct(x.n, total)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </PanelCard>
  );
}
