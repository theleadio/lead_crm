import type { EnquiryRow } from "@/lib/enquiries/types";
import type { DealSummary } from "@/lib/people/types";
import { enumLabel } from "../../../../lib/classes/types.ts";
import { isActiveStatus } from "../../../../lib/enquiries/types.ts";
import { formatDate, formatDateTime } from "../../../../lib/format/date.ts";

// Spec §9.13 view logic, in a plain module so a test can drive it without a
// browser, and so the server page can import its values (a `"use client"`
// module would hand it a reference instead; tests/client-boundary.test.ts).
// The columns in §9.13's order, plus Team after Category (migration
// 019: the team decides who works it).
export const QUEUE_COLUMNS = [
  "Person",
  "Channel",
  "Category",
  "Team",
  "Status",
  "Assigned",
  "First message",
  "Last message",
  "First response",
  "Age",
] as const;

// §9.13 spec: an unset value reads as a dash, never blank, zero or a guess.
export const DASH = "—";

// Words, not a colour: the text that sits beside the past-SLA highlight so
// the state survives without colour (§14).
export const PAST_SLA_MARKER = "Past SLA";

// enumLabel only capitalises the first letter; these values need their own
// words ("Whatsapp", "Hrdc" and "Ai resolved" read as typos).
const LABELS: Record<string, string> = {
  whatsapp: "WhatsApp",
  ctwa: "WhatsApp ad",
  hrdc: "HRDC",
  walk_in: "Walk-in",
  web_form: "Help form",
  waiting_customer: "Waiting on customer",
  active: "Open or waiting",
  ai_resolved: "Resolved by AI",
  human_resolved: "Resolved",
};
export const enquiryLabel = (value: string) =>
  LABELS[value] ?? enumLabel(value);

// Whole minutes since the enquiry started waiting, in the largest two units.
export function ageLabel(minutes: number): string {
  if (minutes < 1) return "Under a minute";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    const rest = minutes % 60;
    return rest ? `${hours}h ${rest}m` : `${hours}h`;
  }
  const days = Math.floor(hours / 24);
  const rest = hours % 24;
  return rest ? `${days}d ${rest}h` : `${days}d`;
}

// The queue is about this week: a date in the current year drops the year
// ("26 Oct, 5:05pm"); an older one keeps it.
export function queueDateTime(date: string, now: Date = new Date()): string {
  return formatDateTime(date).replace(` ${formatDate(now).slice(-4)},`, ",");
}

// How long the first reply took — the number the SLA is about — rather than
// a second timestamp to subtract by eye.
export function responseLabel(row: EnquiryRow): string {
  if (!row.firstResponseAt) return DASH;
  if (!row.firstMessageAt) return queueDateTime(row.firstResponseAt);
  const ms = Date.parse(row.firstResponseAt) - Date.parse(row.firstMessageAt);
  return ageLabel(Math.max(0, Math.floor(ms / 60_000)));
}

// One row's cells, in QUEUE_COLUMNS order. The name has already fallen back
// to the phone on the server (§11.2, `displayName`). A category reads with
// its label from Settings; a code with no row left falls back to its words.
export function queueCells(row: EnquiryRow): string[] {
  return [
    row.personName,
    enquiryLabel(row.channel),
    row.category ? (row.categoryLabel ?? enquiryLabel(row.category)) : DASH,
    row.teamName,
    enquiryLabel(row.status),
    row.assigneeName ?? DASH,
    row.firstMessageAt ? queueDateTime(row.firstMessageAt) : DASH,
    row.lastMessageAt ? queueDateTime(row.lastMessageAt) : DASH,
    responseLabel(row),
    ageLabel(row.waitedMinutes),
  ];
}

export type QueueAccess = {
  viewerId: string;
  // §6 enquiry write: super_admin, support, part_time.
  canWrite: boolean;
  // §6 "A": part_time, limited to rows assigned to them.
  assignedOnly: boolean;
  // The viewer's teams (migration 019): their rows are theirs to work,
  // whatever the role.
  teamIds: string[];
  // §6 deal write: converting opens a deal, so it needs both.
  canWriteDeal?: boolean;
  // Finance: converts any enquiry they can read, to an HRDC deal only.
  hrdcConvertOnly?: boolean;
};

// Whether any row could offer an action: the Actions column shows.
export const mayWriteAny = (access: QueueAccess) =>
  access.canWrite || access.teamIds.length > 0;

// What the screen offers on a row. Mirrors the service's rules
// (lib/enquiries/access.ts, service.ts) so no control is shown that the route
// would refuse — the route still checks (§9.13).
export function rowActions(row: EnquiryRow, access: QueueAccess) {
  const inTeam = access.teamIds.includes(row.teamId);
  const mayTouch =
    inTeam ||
    (access.canWrite &&
      (!access.assignedOnly || row.assignedUserId === access.viewerId));
  return {
    // Handing work out is for the roles that write every enquiry, and for
    // the enquiry's own team.
    assign: mayTouch && (inTeam || !access.assignedOnly),
    category: mayTouch,
    // Closing is final, so only an enquiry still being worked offers it.
    close: mayTouch && isActiveStatus(row.status),
    // Converting closes it too, and opens a deal.
    convert:
      isActiveStatus(row.status) &&
      ((mayTouch && Boolean(access.canWriteDeal)) ||
        Boolean(access.hrdcConvertOnly)),
  };
}

// The context panel's open deals: anything not yet won or lost (§12.5).
export const openDeals = (deals: DealSummary[]) =>
  deals.filter((d) => d.stage !== "won" && d.stage !== "lost");

// The queue's URL, built from the view (§7 shape). The page reads the same
// keys back, so a link or a reload lands on the same view.
export type QueueView = {
  q: string;
  status: string;
  category: string;
  team: string;
  myTeams: boolean;
  channel: string;
  assignee: string;
  mine: boolean;
  sort: string;
  page: number;
  selected: string;
};

export function queueParams(v: QueueView): URLSearchParams {
  const p = new URLSearchParams();
  if (v.q) p.set("q", v.q);
  // `active` is the default, so it stays out of the URL.
  if (v.status && v.status !== "active") p.set("filter[status]", v.status);
  if (v.category) p.set("filter[category]", v.category);
  if (v.team) p.set("filter[team]", v.team);
  if (v.myTeams) p.set("filter[myTeams]", "true");
  if (v.channel) p.set("filter[channel]", v.channel);
  if (v.assignee) p.set("filter[assignee]", v.assignee);
  if (v.mine) p.set("filter[mine]", "true");
  if (v.sort) p.set("sort", v.sort);
  if (v.page > 1) p.set("page", String(v.page));
  if (v.selected) p.set("selected", v.selected);
  return p;
}

// Whether any filter narrows the default view, so an empty table can tell
// "nothing yet" from "nothing matches" (§13).
export const isFiltered = (v: QueueView) =>
  Boolean(
    v.q ||
    v.status !== "active" ||
    v.category ||
    v.team ||
    v.myTeams ||
    v.channel ||
    v.assignee ||
    v.mine,
  );
