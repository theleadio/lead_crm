import type { Pipeline, Stage } from "../deals/types.ts";

// How far ahead Free workshops look, in Kuala Lumpur
// days. 14 until 20 Dec 2026; widened to 30 (Zixuan).
export const HOME_WINDOW_DAYS = 30;

// Upcoming classes has no end date, so Home reads at most this many (six
// pages); the rest are on Classes. Keeps Home's load flat as the calendar
// fills (review, 21 Dec 2026).
export const HOME_CLASSES_MAX = 36;

// Shapes for the §9.0 Home panels. Read-only: nothing on Home writes, so
// there is no `version` on any of these (§7 concurrency).

export type HomeTask = {
  id: string;
  type: string;
  title: string;
  // Second line: who or what the task hangs off, "—" when it hangs off nothing.
  who: string | null;
  // Where the row goes; null when the task has no record to open.
  href: string | null;
  dueAt: string;
  isOverdue: boolean;
};

export type HomeTasks = {
  // At most ten (§9.0 panel), oldest overdue first.
  tasks: HomeTask[];
  // How many more are overdue or due today beyond the ten shown.
  moreCount: number;
  overdueCount: number;
  todayCount: number;
};

export type HomeStageTotal = {
  stage: Stage;
  count: number;
  // numeric(12,2) as text, summed by the database (§4, §12.7).
  totalMyr: string;
};

export type HomePipelineTotals = {
  pipeline: Pipeline;
  // Open stages only: won and lost are not open work (§9.0).
  stages: HomeStageTotal[];
  openCount: number;
  openTotalMyr: string;
};

export type HomeClass = {
  id: string;
  code: string;
  courseName: string;
  startDate: string;
  endDate: string;
  language: "en" | "zh";
  mode: "in_person" | "online" | "hybrid";
  venue: string | null;
  city: string | null;
  status: string;
  capacity: number;
  // Seats taken per §12.1.
  // Seats sold (confirmed and beyond); HRDC-funded and other unpaid seat-
  // holders are shown apart and do not count as sold (11 Dec 2026).
  sold: number;
  hrdc: number;
  pending: number;
  // WhatsApp opt-ins from the Meta campaigns linked to this class (migration
  // 023): distinct live people, all time. null when this viewer may not see
  // lead counts (canSeeLeadCounts).
  optins: { linkedCampaigns: number; people: number } | null;
};

// A free workshop on Home, read from its GHL registration form's name
// (lib/home/workshops.ts). Not a class, so there is no id to link to.
export type HomeWorkshop = {
  title: string;
  language: "en" | "zh";
  // YYYY-MM-DD
  date: string;
  // Distinct live people who registered on any of its forms, all time.
  signups: number;
  // How many of them chose each session, for a sign-up form that asks one.
  // Empty for the others.
  sessions: { label: string; people: number }[];
  // The same people by where they came from (lib/home/signup-source.ts).
  sources: { ad: number; organic: number; unknown: number };
  // How many registration forms were merged into this workshop.
  forms: number;
  // Sign-up goal set on Home (app_setting), null until someone sets one;
  // goalVersion is what an edit sends back (§7).
  goal: number | null;
  goalVersion: number | null;
};

// One count per item, and null for an item this role cannot act on (§9.0:
// "each shown only to roles that can act on it"). Operations approves notices
// but only reads people; sales is the other way round.
export type HomeNeedsAttention = {
  // People flagged by the §12.2 duplicate rules, still live.
  needsReview: number | null;
  // Change notices waiting for approval on 9.10 (§5 `class_notice`).
  pendingNotices: number | null;
  // §11.3 Stripe payments waiting to be matched (not refunded in full), for
  // payment-write roles; `paymentId` when there is exactly one, so the row
  // opens its match screen.
  unmatchedPayments: { count: number; paymentId: string | null } | null;
  // Same course, start date and language on two live classes that both have
  // sign-ups (the 14 Dec Penang workshop was entered twice), for roles that
  // edit classes. Counts groups, not classes.
  duplicateClasses: number | null;
};
