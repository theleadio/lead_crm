// Pure helpers for the Ads report overview (11 Dec layout): which period a
// button means, the period before it, and spend and revenue summed per day or
// per month. No database here, so the tests need none.

const DAY = 86_400_000;
const ms = (d: string) => Date.parse(`${d}T00:00:00Z`);
const ymd = (n: number) => new Date(n).toISOString().slice(0, 10);

export const PERIODS = [
  { id: "7d", label: "Last 7 days" },
  { id: "30d", label: "Last 30 days" },
  { id: "lastweek", label: "Last week" },
  { id: "month", label: "This month" },
  { id: "lastmonth", label: "Last month" },
] as const;
export type PeriodId = (typeof PERIODS)[number]["id"] | "custom";

export function addDays(day: string, n: number): string {
  return ymd(ms(day) + n * DAY);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((ms(to) - ms(from)) / DAY) + 1;
}

const monday = (day: string) =>
  addDays(day, -((new Date(ms(day)).getUTCDay() + 6) % 7));

// A button's range, ending today at the latest. Whole days, both ends in.
export function periodRange(
  id: string,
  today: string,
): { id: Exclude<PeriodId, "custom">; from: string; to: string } {
  const first = `${today.slice(0, 8)}01`;
  switch (id) {
    case "7d":
      return { id: "7d", from: addDays(today, -6), to: today };
    case "lastweek": {
      const m = monday(today);
      return { id: "lastweek", from: addDays(m, -7), to: addDays(m, -1) };
    }
    case "month":
      return { id: "month", from: first, to: today };
    case "lastmonth": {
      const to = addDays(first, -1);
      return { id: "lastmonth", from: `${to.slice(0, 8)}01`, to };
    }
    default:
      return { id: "30d", from: addDays(today, -29), to: today };
  }
}

// The same number of days straight before the period.
export function previousPeriod(from: string, to: string) {
  const n = daysBetween(from, to);
  return { from: addDays(from, -n), to: addDays(from, -1) };
}

type Money = { day: string; value: number };

export function sumBetween(rows: Money[], from: string, to: string): number {
  let s = 0;
  for (const r of rows) if (r.day >= from && r.day <= to) s += r.value;
  return s;
}

// One value per calendar day from `from` to `to`, zero where a day has none.
export function perDay(rows: Money[], from: string, to: string): Money[] {
  const by = new Map<string, number>();
  for (const r of rows) by.set(r.day, (by.get(r.day) ?? 0) + r.value);
  const out: Money[] = [];
  for (let d = from; d <= to; d = addDays(d, 1))
    out.push({ day: d, value: by.get(d) ?? 0 });
  return out;
}

// The `count` calendar months ending in today's month, oldest first.
export function lastMonths(today: string, count: number): string[] {
  let y = Number(today.slice(0, 4));
  let m = Number(today.slice(5, 7));
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    out.unshift(`${y}-${String(m).padStart(2, "0")}`);
    m -= 1;
    if (m === 0) {
      m = 12;
      y -= 1;
    }
  }
  return out;
}

export function perMonth(rows: Money[], months: string[]): number[] {
  return months.map((m) => sumBetween(rows, `${m}-01`, `${m}-31`));
}

// Change against the period before, as a whole percent; null when the earlier
// figure is zero (a percentage of nothing says nothing).
export function changePct(now: number, before: number): number | null {
  return before > 0 ? Math.round(((now - before) / before) * 100) : null;
}

// The day ranges the Overview must read: the chosen period, the period before
// it and the six-month chart. They are merged where they touch or overlap, and
// each read is at most `maxDays` long (the report's limit), so no day is read
// twice and no old range is cut short. (Before 24 Dec 2026 one wide read was
// clipped to the last 400 days, so an old period showed RM0.)
export function readWindows(
  ranges: { from: string; to: string }[],
  maxDays = 400,
): { from: string; to: string }[] {
  const sorted = [...ranges].sort((a, b) => a.from.localeCompare(b.from));
  const merged: { from: string; to: string }[] = [];
  for (const r of sorted) {
    const last = merged.at(-1);
    if (last && r.from <= addDays(last.to, 1)) {
      if (r.to > last.to) last.to = r.to;
    } else merged.push({ ...r });
  }
  const out: { from: string; to: string }[] = [];
  for (const m of merged) {
    let from = m.from;
    while (daysBetween(from, m.to) > maxDays) {
      out.push({ from, to: addDays(from, maxDays - 1) });
      from = addDays(from, maxDays);
    }
    out.push({ from, to: m.to });
  }
  return out;
}
