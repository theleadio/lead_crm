import {
  PAYMENT_STATUS_LABEL,
  type PaymentStatus,
} from "../enrolments/payment-status-label.ts";
// Shapes and display rules for classes (spec §5 `class`, §9.8, §12.1). Pure
// data — no database import — so both server and client components can use it.
import { formatDateRange } from "../format/date.ts";

// §5 `class_status`. The list reports the stored value and never recomputes
// it: §12.1 derives status in the database, and draft, cancelled and
// completed are set by people and override the seat-derived ones.
export const CLASS_STATUSES = [
  "draft",
  "open",
  "few_seats",
  "full",
  "cancelled",
  "completed",
] as const;
export type ClassStatus = (typeof CLASS_STATUSES)[number];

export const CLASS_LANGUAGES = ["en", "zh"] as const;
export type ClassLanguage = (typeof CLASS_LANGUAGES)[number];

// The classroom fits 30. More is allowed on request, so this is a default and
// a confirmation in the class form, not a database rule (4 Nov 2026).
export const ROOM_SEATS = 30;
// Where classes run unless they go to Penang or JB (Zixuan, 23 Dec 2026).
export const HOME_VENUE = {
  name: "AI365 Hub, Oval Damansara",
  address: "AI365 Hub, Oval Damansara, Kuala Lumpur",
  city: "Kuala Lumpur",
};
// When they run. Free events have their own times.
export const CLASS_HOURS = { start: "09:00", end: "17:00" };
// The start and end time choices: every 30 minutes. A stored time off the half
// hour (9:15) is added, so opening the form never changes it.
export function timeChoices(current: string): string[] {
  const all = Array.from(
    { length: 48 },
    (_, i) =>
      `${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`,
  );
  return !current || all.includes(current) ? all : [...all, current].sort();
}
export const CLASS_MODES = ["in_person", "online", "hybrid"] as const;
export type ClassMode = (typeof CLASS_MODES)[number];

// One row of the §9.8 list. No `online_url` (§5: never shown publicly) and no
// price — the list shows neither.
export type ClassListItem = {
  id: string;
  code: string;
  courseId: string;
  courseName: string;
  // ISO dates and HH:MM times, formatted by the database so no JS `Date`
  // touches them (§4).
  startDate: string;
  endDate: string;
  startTime: string | null;
  endTime: string | null;
  language: ClassLanguage;
  mode: ClassMode;
  venueName: string | null;
  city: string | null;
  capacity: number;
  // §12.1, split: confirmed-and-beyond, then live reservations.
  confirmedCount: number;
  reservedCount: number;
  // The seat bar (11 Dec 2026): sold, then HRDC-funded unpaid, then other
  // unpaid. All three hold a seat; only `soldCount` is sold.
  soldCount: number;
  hrdcCount: number;
  pendingCount: number;
  seatsAvailable: number;
  status: string;
  isPublic: boolean;
  // Integer row version (migration 005); 9.9 sends it back as If-Match (§7).
  version: number;
};

type BadgeVariant =
  "default" | "secondary" | "success" | "warning" | "destructive";

// §9.8 status colours: draft grey, open green, few_seats amber, full blue,
// cancelled red, completed grey. The label carries the meaning too, so the
// colour is never the only signal.
export const CLASS_STATUS_BADGE: Record<
  ClassStatus,
  { label: string; variant: BadgeVariant }
> = {
  draft: { label: "Draft", variant: "secondary" },
  open: { label: "Open", variant: "success" },
  few_seats: { label: "Few seats", variant: "warning" },
  full: { label: "Full", variant: "default" },
  cancelled: { label: "Cancelled", variant: "destructive" },
  completed: { label: "Completed", variant: "secondary" },
};

// A status the screen doesn't know is shown as plain text rather than
// breaking the row.
export function classStatusBadge(status: string) {
  return (
    CLASS_STATUS_BADGE[status as ClassStatus] ?? {
      label: status,
      variant: "secondary" as const,
    }
  );
}

// The tag on the dashboard cards and the Classes list (Shawn, 23 Dec 2026:
// "no point on this, just show full"): only Full, when the seats held reach
// the capacity whatever the stored status, and Cancelled or Completed so
// those stay recognisable. Draft, Open and Few seats show no tag. The stored
// status is unchanged and still set on the class page.
export function classListBadge(
  status: string,
  held: number,
  capacity: number,
): { label: string; variant: BadgeVariant } | null {
  if (status === "cancelled" || status === "completed")
    return classStatusBadge(status);
  if (status === "full" || (capacity > 0 && held >= capacity))
    return CLASS_STATUS_BADGE.full;
  return null;
}

export function seatBarColor(status: string): string {
  if (status === "full") return "bg-primary";
  if (status === "few_seats") return "bg-warning";
  if (status === "cancelled") return "bg-ink-subtle";
  return "bg-success";
}

// One roster row on the 9.10 Roster tab (§9.10, §5 `enrolment`). No phone and
// no email: the tab shows who is in the class, not how to reach them, and
// marketing has no enrolment read at all (§6).
export type RosterRow = {
  id: string;
  personId: string;
  // §11.2: a WhatsApp-only person has no name, so the phone stands in.
  personName: string;
  companyName: string | null;
  icNumber: string | null;
  status: string;
  payerType: string;
  bookerName: string | null;
  pricePaidMyr: string | null;
  seatReservedUntil: string | null;
  createdAt: string;
  // §12.1, decided by the one seat predicate rather than by reading `status`
  // again on screen (design 3).
  holdsSeat: boolean;
  // Paid or not, from payments, the covering seat or the sign-up sheet; null
  // where the viewer may not read payments.
  paymentStatus: PaymentStatus | null;
  // Level mix: what this person finished before this class started. A
  // workshop counts, so a workshop alum is not a first-timer.
  firstTimer: boolean;
  priorMastery: boolean;
  priorCertification: boolean;
  // LEADER Club, read from the LMS; null when the LMS could not be reached.
  leadersClub: boolean | null;
  // Staff remark (migration 038) and the row version to edit it with.
  remark: string | null;
  version: number;
  // Funding, to show HRDC pending (22 Dec 2026).
  fundingType: string | null;
  // Contact for follow-up of unpaid people; null where the viewer may not
  // read people.
  email: string | null;
  phone: string | null;
};

// What each Roster column sorts by: the text on screen for words, the real
// value for money and dates. null is a cell that shows "—".
const ROSTER_SORT = {
  name: (r) => r.personName,
  company: (r) => r.companyName,
  icNumber: (r) => r.icNumber,
  status: (r) => enumLabel(r.status),
  seat: (r) => (r.holdsSeat ? 0 : 1),
  // First-timers, then other returning people, Mastery, Certification, both.
  level: (r) =>
    r.firstTimer
      ? 0
      : 1 + (r.priorMastery ? 1 : 0) + (r.priorCertification ? 2 : 0),
  price: (r) => (r.pricePaidMyr ? Number(r.pricePaidMyr) : null),
  payment: (r) =>
    r.paymentStatus ? PAYMENT_STATUS_LABEL[r.paymentStatus] : null,
  enrolled: (r) => r.createdAt,
  remark: (r) => r.remark,
} satisfies Record<string, (r: RosterRow) => string | number | null>;
export type RosterSortColumn = keyof typeof ROSTER_SORT;

// `column` ascending, `-column` descending (§7). Blank cells stay last both
// ways, and equal rows keep the order they came in.
// Seats that no longer count (cancelled, refunded, moved to another class).
// The roster hides them until staff open them; counts and exports keep them.
export const GONE_STATUSES = ["cancelled", "refunded", "transferred"];
export const isGoneSeat = (r: Pick<RosterRow, "status">): boolean =>
  GONE_STATUSES.includes(r.status);

export function sortRoster(
  rows: RosterRow[],
  sort: string | undefined,
): RosterRow[] {
  if (!sort) return rows;
  const down = sort.startsWith("-");
  const value: (r: RosterRow) => string | number | null =
    ROSTER_SORT[(down ? sort.slice(1) : sort) as RosterSortColumn];
  return [...rows].sort((a, b) => {
    const x = value(a);
    const y = value(b);
    if (x === null || y === null)
      return (x === null ? 1 : 0) - (y === null ? 1 : 0);
    const order =
      typeof x === "number" && typeof y === "number"
        ? x - y
        : String(x).localeCompare(String(y), "en");
    return down ? -order : order;
  });
}

export type LevelMix = {
  seats: number;
  firstTimers: number;
  mastery: number;
  certification: number;
  // null when the LMS could not be reached, so 0 is never shown as an answer.
  leadersClub: number | null;
};

// Counts the seat-holders only: who will be in the room. One person can fall
// in several groups (Mastery and Certification alum, and LC), so the groups
// do not add up to `seats`; only first-timer excludes the others.
export function levelMix(rows: RosterRow[]): LevelMix {
  const seated = rows.filter((r) => r.holdsSeat);
  const count = (f: (r: RosterRow) => boolean) => seated.filter(f).length;
  return {
    seats: seated.length,
    firstTimers: count((r) => r.firstTimer),
    mastery: count((r) => r.priorMastery),
    certification: count((r) => r.priorCertification),
    leadersClub: rows.some((r) => r.leadersClub === null)
      ? null
      : count((r) => r.leadersClub === true),
  };
}

// One notice on the 9.10 Notices tab (§5 `class_notice`, §7.1). `sentAt` and
// `sendError` are Shawn's worker's columns (§12.11) — read here, never written.
export type ClassNoticeRecord = {
  id: string;
  status: string;
  changedFields: Record<string, { from: string | null; to: string | null }>;
  messageEn: string | null;
  messageZh: string | null;
  recipientCount: number;
  createdByName: string | null;
  createdAt: string;
  approvedByName: string | null;
  approvedAt: string | null;
  sentAt: string | null;
  sendError: string | null;
};

// A class's on-screen name. LMS classes carry the cohort slug as their code
// ("youth-vibe-coding-bootcamp-2026-12-18-builder"), so the name is the course
// plus whatever follows the date, minus the language the card already shows:
// "Youth Vibe Coding Bootcamp · Builder". Any other code (SalesProcess
// imports, hand-typed: "full-stack-building-2-3-Dec") is never shown: the
// course name stands alone, and screens keep the code for hover.
const SLUG_TAIL = /^[a-z0-9-]+-\d{4}-\d{2}-\d{2}(?:-([a-z0-9-]+))?$/;
// Language is shown on its own. "sites" stays: a Sites funnel import copied an
// older class of the same course and day, and is told apart only by it.
const SKIP_WORDS = new Set(["en", "zh", "cn"]);
const UPPER_WORDS = new Set(["ai", "vip", "hrdc", "lc", "kl", "pg", "jb"]);

export function classTitle(code: string, courseName: string): string {
  const words = (SLUG_TAIL.exec(code)?.[1] ?? "").split("-");
  // Digits right after the date end a date range ("…-2026-12-02-03"); digits
  // later on belong to the variant ("…-batch-2" reads "Batch 2").
  const dateEnd = words.findIndex((w) => !/^\d+$/.test(w));
  const variant = words
    .slice(dateEnd === -1 ? words.length : dateEnd)
    .filter((w) => w && !SKIP_WORDS.has(w))
    .map((w) =>
      UPPER_WORDS.has(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1),
    )
    .join(" ");
  return variant ? `${courseName} · ${variant}` : courseName;
}

// classTitle for screens with no language of their own (enrolments list,
// timeline): a Chinese run is marked, an English one is the default.
export function classLabel(
  code: string,
  courseName: string,
  language: string,
): string {
  const title = classTitle(code, courseName);
  return language === "zh" ? `${title} · Chinese` : title;
}

// A class on its own, with nothing beside it to say when or in which language:
// "Claude AI Mastery, 09 Jan 2027, Chinese".
export function classFullName(cls: {
  code: string;
  courseName: string;
  language: string;
  startDate: string;
  endDate: string;
}): string {
  const dates = formatDateRange(cls.startDate, cls.endDate);
  return `${classTitle(cls.code, cls.courseName)}, ${dates}, ${cls.language === "zh" ? "Chinese" : "English"}`;
}

// The person timeline's enrolment line: "Enrolment in AI Agentic Automation
// Certification, 11 – 12 Nov 2026: confirmed".
export function enrolmentLine(
  code: string,
  cls: { course: string; language: string; start: string; end: string },
  status: string,
): string {
  const name = classLabel(code, cls.course, cls.language);
  const dates = formatDateRange(cls.start, cls.end);
  return `Enrolment in ${name}, ${dates}: ${status.replace(/_/g, " ")}`;
}

// An enum value as a label: "payment_pending" reads "Payment pending". One
// formatter beats a map per column, and a value the screen doesn't know
// still reads as words (§13).
export function enumLabel(value: string): string {
  const words = value.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}
