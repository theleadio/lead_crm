import Link from "next/link";
import { kualaLumpurDay } from "@/lib/validation/report";
import { ChevronRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { SeatBar } from "@/components/seat-bar";
import { classStatusBadge, classTitle } from "@/lib/classes/types";
import { formatDateRange } from "@/lib/format/date";
import { HOME_CLASSES_MAX, type HomeClass } from "@/lib/home/types";
import { CardPager } from "./card-pager";

const DAY = 24 * 60 * 60 * 1000;

// "Push" hint: a class at most this many days out that is under half sold.
// A display aid for sales, not a stored state; tune here.
const PUSH_WITHIN_DAYS = 7;
const PUSH_BELOW_SHARE = 0.5;

// Whole days from today (Malaysian calendar, §4) to a YYYY-MM-DD date.
export function daysUntil(date: string, today: string): number {
  return Math.round((Date.parse(date) - Date.parse(today)) / DAY);
}

export function startsLabel(days: number): string {
  if (days <= 0) return "Starts today";
  if (days === 1) return "Starts tomorrow";
  return `Starts in ${days} days`;
}

// Spec §9.0 Home. One card per upcoming class, six at a time, built like the
// deals stage cards: seats sold is the headline number, so sales can see at a
// glance which class still needs selling. Every upcoming class since 21 Dec
// 2026 (Zixuan); before that only the next 30 days.
export function ClassesPanel({ classes }: { classes: HomeClass[] }) {
  const today = kualaLumpurDay();
  // The query reads one past the cap: that row only says "there are more".
  const more = classes.length > HOME_CLASSES_MAX;
  const shown = classes.slice(0, HOME_CLASSES_MAX);
  const heading = (
    <div className="flex flex-wrap items-center gap-2.5">
      <h2 className="text-lg font-bold">Upcoming classes</h2>
      <span className="bg-surface-sunken text-ink-muted rounded-full px-2 py-0.5 text-xs font-semibold">
        {more ? `${HOME_CLASSES_MAX}+` : shown.length}
      </span>
    </div>
  );
  const allClasses = (
    <Link
      href="/classes"
      className="text-blue-ink flex items-center gap-1 text-[13px] font-semibold"
    >
      All classes
      <ChevronRight aria-hidden="true" className="size-3.5" />
    </Link>
  );

  return (
    <section className="flex flex-col gap-3.5">
      {classes.length === 0 ? (
        <>
          <header className="flex flex-wrap items-center justify-between gap-3">
            {heading}
            {allClasses}
          </header>
          <div className="border-line bg-surface-raised text-ink-muted rounded-md border px-5 py-6 text-sm">
            <p className="text-ink font-medium">No upcoming class.</p>
            <p className="mt-1">
              Classes appear here once they are scheduled.{" "}
              <Link href="/classes" className="text-blue-ink font-semibold">
                Open Classes
              </Link>
              .
            </p>
          </div>
        </>
      ) : (
        <CardPager
          heading={heading}
          link={allClasses}
          what="classes"
          cards={shown.map((c) => (
            <SeatCard key={c.id} cls={c} days={daysUntil(c.startDate, today)} />
          ))}
        />
      )}
    </section>
  );
}

function SeatCard({ cls: c, days }: { cls: HomeClass; days: number }) {
  const status = classStatusBadge(c.status);
  const title = classTitle(c.code, c.courseName);
  const share = c.capacity > 0 ? c.sold / c.capacity : 0;
  const pct = Math.min(100, Math.round(share * 100));
  const left = Math.max(0, c.capacity - c.sold - c.hrdc - c.pending);
  // Draft and full classes take no bookings to push.
  const needsPush =
    ["open", "few_seats"].includes(c.status) &&
    days <= PUSH_WITHIN_DAYS &&
    share < PUSH_BELOW_SHARE;
  const where =
    c.mode === "online"
      ? "Online"
      : [c.venue, c.city].filter(Boolean).join(", ") || "Venue not set";

  return (
    // A stretched link, not a wrapping one: the pending-payment line inside is
    // its own link, and a link cannot sit inside a link.
    <div className="border-line bg-surface-raised hover:bg-surface-muted relative flex h-full flex-col gap-4 rounded-md border p-5">
      <Link
        href={`/classes/${c.id}`}
        aria-label={`Open ${title}`}
        className="focus-visible:outline-focus-ring absolute inset-0 rounded-md focus-visible:outline-2 focus-visible:outline-offset-2"
      />
      <span className="flex items-start justify-between gap-3">
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate text-[13px] font-bold" title={c.code}>
            {title}
          </span>
        </span>
        {/* A draft that already has sold seats shows no tag (Dr Lau asked
            "what is draft", 22 Dec): the status stays on the class page. */}
        {!(c.status === "draft" && c.sold > 0) && (
          <Badge variant={status.variant}>{status.label}</Badge>
        )}
      </span>

      <span className="text-ink-muted text-xs">
        {formatDateRange(c.startDate, c.endDate)} ·{" "}
        {c.language === "zh" ? "中文" : "English"} · {where}
      </span>

      {/* Seats sold leads the card. The count is written out beside the
          bar, so the colour is never the only signal (§13). */}
      <span className="flex flex-col gap-2">
        <span className="flex items-end justify-between gap-2">
          <span className="flex items-end gap-1.5">
            <span className="text-[28px] leading-none font-bold tabular-nums">
              {c.sold}
            </span>
            <span className="text-ink-muted text-[13px]">
              / {c.capacity} seats sold
            </span>
          </span>
          <span className="text-ink-muted text-[13px] tabular-nums">
            {pct}%
          </span>
        </span>
        <SeatBar
          capacity={c.capacity}
          sold={c.sold}
          hrdc={c.hrdc}
          pending={c.pending}
          status={c.status}
          className="h-2"
        />
        {(c.hrdc > 0 || c.pending > 0) && (
          <span className="text-ink text-sm font-semibold">
            {c.hrdc > 0 && <>{c.hrdc} HRDC reserved</>}
            {c.hrdc > 0 && c.pending > 0 && " · "}
            {c.pending > 0 && (
              <Link
                href={`/classes/${c.id}?tab=roster&pending=1`}
                className="text-blue-ink relative z-10 underline underline-offset-2"
              >
                {c.pending} pending payment
                {c.pendingHrdc > 0 && ` (${c.pendingHrdc} HRDC)`}
              </Link>
            )}
          </span>
        )}
      </span>

      {c.optins && (
        <span className="text-ink-muted text-xs">
          {c.optins.linkedCampaigns === 0 ? (
            "No campaign linked"
          ) : (
            <>
              <span className="text-ink font-semibold tabular-nums">
                {c.optins.people}
              </span>{" "}
              WhatsApp {c.optins.people === 1 ? "opt-in" : "opt-ins"}
            </>
          )}
        </span>
      )}

      <span className="mt-auto flex min-h-6 flex-wrap items-center justify-between gap-2 text-sm">
        <span className="text-ink-muted">
          {left} {left === 1 ? "seat" : "seats"} left · {startsLabel(days)}
        </span>
        {needsPush && <Badge variant="warning">Needs a push</Badge>}
      </span>
    </div>
  );
}
