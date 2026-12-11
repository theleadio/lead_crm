import { EmptyRow, TableCard } from "@/components/list-kit";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { getCurrentUser } from "@/lib/auth/current-user";
import { formatMoneyMyr } from "@/lib/format/money";
import {
  SOURCE_BUCKETS,
  weeklySummary,
  type WeeklySummary,
} from "@/lib/reports/weekly";
import { adsReportQuerySchema, kualaLumpurDay } from "@/lib/validation/report";
import { PanelError } from "../../dashboard/panel-kit";
import {
  money,
  pct,
  perSignup,
  SOURCE_TEXT,
  Stat,
} from "./panels/weekly-summary";

// The Summary tab (owner, 11 Dec): the Weekly and Ad details views were hard
// to read, so this one answers the five questions first, in plain words and in
// this order: how many signed up, how many paid and how many are waiting, what
// Meta cost, what one Meta signup cost, and how much of that can be trusted
// (the match rate). It reads the same weekly summary as the other tabs, so the
// numbers agree with them. Read-only.

const DAY = 86_400_000;
const dayMs = (d: string) => Date.parse(`${d}T00:00:00Z`);
const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export const RANGES = [
  { id: "7d", label: "Last 7 days" },
  { id: "30d", label: "Last 30 days" },
  { id: "month", label: "This month" },
  { id: "lastmonth", label: "Last month" },
] as const;
type RangeId = (typeof RANGES)[number]["id"];

export function summaryRange(id: string | null, today = kualaLumpurDay()) {
  const range: RangeId = RANGES.some((r) => r.id === id)
    ? (id as RangeId)
    : "30d";
  const first = `${today.slice(0, 8)}01`;
  if (range === "7d")
    return { range, from: ymd(dayMs(today) - 6 * DAY), to: today };
  if (range === "30d")
    return { range, from: ymd(dayMs(today) - 29 * DAY), to: today };
  if (range === "month") return { range, from: first, to: today };
  const to = ymd(dayMs(first) - DAY);
  return { range, from: `${to.slice(0, 8)}01`, to };
}

const longDate = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

export async function SummaryTab({
  user,
  searchParams,
}: {
  user: NonNullable<Awaited<ReturnType<typeof getCurrentUser>>>;
  searchParams: URLSearchParams;
}) {
  const { range, from, to } = summaryRange(searchParams.get("range"));
  let summary: WeeklySummary | null = null;
  try {
    summary = await weeklySummary(
      user,
      adsReportQuerySchema.parse({ from, to }),
    );
  } catch (err) {
    console.error("[ads report] summary failed", err);
  }

  return (
    <div className="flex flex-col gap-6">
      <nav
        aria-label="Period"
        className="flex flex-wrap items-center gap-2 text-sm"
      >
        {RANGES.map((r) => (
          <a
            key={r.id}
            href={`?tab=summary&range=${r.id}`}
            aria-current={r.id === range ? "page" : undefined}
            className={
              r.id === range
                ? "bg-primary text-on-blue rounded-md px-3 py-1.5 font-semibold"
                : "border-line hover:bg-surface-raised rounded-md border px-3 py-1.5"
            }
          >
            {r.label}
          </a>
        ))}
        <span className="text-ink-muted ml-2">
          {longDate(from)} – {longDate(to)}
        </span>
      </nav>
      {summary ? <Body summary={summary} /> : <PanelError what="the summary" />}
      <p className="text-ink-muted text-sm">
        Need more?{" "}
        <a href="?tab=weekly" className="text-primary hover:underline">
          Weekly
        </a>{" "}
        shows one week with each person, and{" "}
        <a href="?tab=details" className="text-primary hover:underline">
          Ad details
        </a>{" "}
        has every campaign and ad.
      </p>
    </div>
  );
}

function Body({ summary }: { summary: WeeklySummary }) {
  const t = summary.totals;
  const matched = summary.match.meta;
  const matchRate = pct(matched, t.signups);
  const lowMatch = t.signups > 0 && matched / t.signups < 0.5;
  const sources = SOURCE_BUCKETS.map((b) => ({
    b,
    n: summary.bySource[b],
  }))
    .filter((s) => s.n > 0)
    .sort((a, z) => z.n - a.n);
  const top = Math.max(1, ...sources.map((s) => s.n));

  return (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Stat label="Paid sign-ups" value={t.signups}>
          Seats that are paid or confirmed
        </Stat>
        <Stat label="Waiting for payment" value={t.pending}>
          Signed up, not paid yet
        </Stat>
        <Stat label="Meta ad spend" value={money(t.spend)}>
          Spent in this period
        </Stat>
        <Stat
          label="Cost per Meta sign-up"
          value={perSignup(t.spend, t.metaSignups)}
        >
          Spend ÷ {t.metaSignups} sign-ups matched to a Meta ad
        </Stat>
        <Stat label="Matched to an ad" value={matchRate}>
          {matched} of {t.signups} sign-ups are credited to a Meta ad
        </Stat>
        <Stat label="Sign-ups from Meta" value={t.metaSignups}>
          Lead form, click-to-WhatsApp or ad link
        </Stat>
      </div>
      {lowMatch && (
        <p className="text-warning text-sm">
          Only {matchRate} of sign-ups can be tied to an ad, so the cost per
          sign-up above reads higher than it really is. It improves as every ad
          carries its tracking link.
        </p>
      )}

      <section className="flex flex-col gap-2">
        <h2 className="text-base font-semibold">Sign-ups per class</h2>
        <TableCard>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Class</TableHead>
                <TableHead>Paid</TableHead>
                <TableHead>Waiting</TableHead>
                <TableHead>From Meta</TableHead>
                <TableHead>Meta spend</TableHead>
                <TableHead>Cost per Meta sign-up</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {summary.classes.length === 0 ? (
                <EmptyRow columns={6}>
                  Nobody signed up in this period.
                </EmptyRow>
              ) : (
                summary.classes.map((c) => (
                  <TableRow key={c.key}>
                    <TableCell>{c.name ?? "No class yet"}</TableCell>
                    <TableCell>{c.signups}</TableCell>
                    <TableCell>{c.pending}</TableCell>
                    <TableCell>{c.meta}</TableCell>
                    <TableCell>{money(c.spend)}</TableCell>
                    <TableCell>{perSignup(c.spend, c.meta)}</TableCell>
                  </TableRow>
                ))
              )}
              {summary.unlinkedSpend !== "0.00" && (
                <TableRow>
                  <TableCell className="text-ink-muted italic">
                    Ads not linked to a class
                  </TableCell>
                  <TableCell colSpan={3} />
                  <TableCell>{formatMoneyMyr(summary.unlinkedSpend)}</TableCell>
                  <TableCell />
                </TableRow>
              )}
            </TableBody>
          </Table>
        </TableCard>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-base font-semibold">Where sign-ups came from</h2>
        {sources.length === 0 ? (
          <p className="text-ink-muted text-sm">Nothing to show yet.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {sources.map((s) => (
              <li
                key={s.b}
                className="grid grid-cols-[11rem_1fr_6rem] items-center gap-3 text-sm"
              >
                <span>{SOURCE_TEXT[s.b]}</span>
                <span
                  aria-hidden="true"
                  className="bg-surface-raised h-3 rounded-full"
                >
                  <span
                    className="bg-primary block h-3 rounded-full"
                    style={{ width: `${Math.round((s.n / top) * 100)}%` }}
                  />
                </span>
                <span className="tabular-nums">
                  {s.n} · {pct(s.n, t.signups)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
