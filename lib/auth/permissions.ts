// Spec 6 permission matrix, as code. One place, used by every API route.
// F = full, E = create/edit, R = read, A = assigned records only, - = none.

import type { Pipeline } from "../deals/types.ts";

export type Role =
  | "super_admin"
  | "management"
  | "marketing"
  | "sales"
  | "support"
  | "operations"
  | "part_time"
  | "finance";

export const ROLES: Role[] = [
  "super_admin",
  "management",
  "marketing",
  "sales",
  "support",
  "operations",
  "part_time",
  "finance",
];

export type Resource =
  | "person"
  | "deal"
  | "enquiry"
  | "class"
  | "enrolment"
  | "payment"
  | "task"
  | "consent"
  | "settings"
  | "audit_log";

type Access = "F" | "E" | "R" | "A" | "-";

// Columns: super_admin, management, marketing, sales, support, operations, part_time, finance
// finance (22 Dec 2026, Zixuan): edits people and companies, writes payments
// and enrolments like operations, edits tasks, reads the rest; no export,
// merge or settings.
// operations edits, merges and deletes people and edits companies since
// 23 Dec 2026 (Zixuan); no erase, data export or company delete.
const MATRIX: Record<
  Resource,
  [Access, Access, Access, Access, Access, Access, Access, Access]
> = {
  person: ["F", "R", "R", "E", "E", "F", "A", "E"], // also covers company
  deal: ["F", "R", "R", "E", "E", "R", "-", "R"],
  enquiry: ["F", "R", "-", "R", "E", "R", "A", "R"],
  class: ["F", "R", "R", "R", "R", "F", "R", "R"], // also covers course
  enrolment: ["F", "R", "-", "R", "R", "F", "-", "E"],
  payment: ["F", "R", "-", "R", "-", "E", "-", "E"], // sales: own deals only; ops/finance: no refund
  task: ["F", "R", "E", "E", "E", "E", "A", "E"],
  consent: ["F", "R", "R", "R", "E", "R", "-", "R"],
  settings: ["F", "-", "-", "-", "-", "-", "-", "-"], // also covers app_user
  // §6 table and O13 (v1.12): super_admin only; §9.16's "+ management" is older.
  audit_log: ["R", "-", "-", "-", "-", "-", "-", "-"],
};

export type Action = "read" | "write" | "delete";

export type Viewer = { id: string; role: Role };

function accessFor(role: Role, resource: Resource): Access {
  return MATRIX[resource][ROLES.indexOf(role)];
}

// Returns whether the viewer may perform the action at all, and whether
// they're limited to records assigned to them (part_time "A").
export function permissionFor(
  viewer: Viewer,
  resource: Resource,
  action: Action,
): { allowed: boolean; assignedOnly: boolean } {
  const access = accessFor(viewer.role, resource);
  const allowed =
    access === "F" ||
    ((access === "E" || access === "A") && action !== "delete") ||
    (access === "R" && action === "read");
  return { allowed, assignedOnly: access === "A" };
}

export class PermissionError extends Error {
  constructor(resource: Resource) {
    super(`You don't have access to ${resource}.`);
  }
}

// Spec 6: requirePermission(session, 'enrolment', 'write', { recordOwnerId })
export function requirePermission(
  viewer: Viewer,
  resource: Resource,
  action: Action,
  opts: { recordOwnerId?: string | null } = {},
): { assignedOnly: boolean } {
  const { allowed, assignedOnly } = permissionFor(viewer, resource, action);
  if (!allowed) throw new PermissionError(resource);
  if (
    assignedOnly &&
    opts.recordOwnerId !== undefined &&
    opts.recordOwnerId !== viewer.id
  ) {
    throw new PermissionError(resource);
  }
  return { assignedOnly };
}

// Spec §6 (v1.2): part-timers create people only together with an enquiry
// assigned to them (built with 9.13) — never from the standalone Add person.
export function canAddPersonStandalone(viewer: Viewer): boolean {
  return (
    viewer.role !== "part_time" &&
    permissionFor(viewer, "person", "write").allowed
  );
}

// Footnote ¹: marketing sees person phone/email masked.
export function masksContactDetails(role: Role): boolean {
  return role === "marketing";
}

// Export CSV row: only super_admin exports person records directly.
// management = "request", marketing = "aggregate only", operations = "class lists".
export function canExportPeople(role: Role): boolean {
  return role === "super_admin";
}

// Export CSV row again, the other half: operations exports "class lists", so
// a class roster (§9.10) is theirs to take out while a person export is not.
// Kept separate from canWriteClass — the matrix gives these on different
// lines, and a reader should see the matrix, not a coincidence.
export function canExportClassLists(viewer: Viewer): boolean {
  return viewer.role === "super_admin" || viewer.role === "operations";
}

// §12.2 review queue: the roles that may work a flagged person — person
// write, excluding the assigned-only kind, whose "A" covers their own
// records rather than everyone else's queue. The §9.0 panel is shown to
// exactly these roles, so both read it from here.
export function canReviewFlagged(viewer: Viewer): boolean {
  const write = permissionFor(viewer, "person", "write");
  return write.allowed && !write.assignedOnly;
}

// Merge person row: super_admin and operations merge; sales/support may propose.
export function mergeAccess(role: Role): "full" | "propose" | "none" {
  if (role === "super_admin" || role === "operations") return "full";
  if (role === "sales" || role === "support") return "propose";
  return "none";
}

// Spec §7 / §9.4 (v1.5): creating and editing companies, and their
// memberships, is super_admin, sales and support; finance (22 Dec 2026) and
// operations (23 Dec 2026) too, Zixuan. Other roles read only.
export function canWriteCompany(viewer: Viewer): boolean {
  return (
    viewer.role === "super_admin" ||
    viewer.role === "sales" ||
    viewer.role === "support" ||
    viewer.role === "operations" ||
    viewer.role === "finance"
  );
}

// Spec §6 course/class row: super_admin and operations have F, everyone else
// reads. Named separately from the class check so a courses route reads as
// one, and so the two resources can diverge without hunting callers (§9.7).
export function canWriteCourse(viewer: Viewer): boolean {
  return viewer.role === "super_admin" || viewer.role === "operations";
}

// The brochure sent with HRDC emails: Finance keeps it too (22 Dec 2026,
// Zixuan), and nothing else on the course.
export function canWriteBrochure(viewer: Viewer): boolean {
  return canWriteCourse(viewer) || viewer.role === "finance";
}

// Spec §6 course/class row again, for classes (§9.9). Same two roles as
// courses today; kept separate so the two can diverge without hunting
// callers.
export function canWriteClass(viewer: Viewer): boolean {
  return viewer.role === "super_admin" || viewer.role === "operations";
}

// Spec §6 enrolment row: super_admin and operations have F, management,
// sales and support read, marketing and part_time have nothing. Named
// separately from the class check because §6 gives them on different lines —
// a support user who may read an enrolment may not change one (§9.11).
export function canWriteEnrolment(viewer: Viewer): boolean {
  return permissionFor(viewer, "enrolment", "write").allowed;
}

// Price paid on an enrolment, for special discounts (18 Dec 2026): whoever
// writes enrolments, plus sales on any enrolment, with or without a deal
// (Zixuan, 18 Dec). Sales get no other enrolment write.
export function canEditEnrolmentPrice(viewer: Viewer): boolean {
  return canWriteEnrolment(viewer) || viewer.role === "sales";
}

// Spec 6 deal row: super_admin, sales and support move and edit deals;
// management, marketing and operations read; part_time has no access.
export function canWriteDeal(viewer: Viewer): boolean {
  return permissionFor(viewer, "deal", "write").allowed;
}

// Finance runs the HRDC board (22 Dec 2026, Zixuan) and, since 30 Dec 2026
// (Shawn), adds and edits Individual (self-payment) deals too, which the
// matrix above can't say. No other deal right follows from this.
// The board stays in the call: the rule has differed by board before.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function canWriteDealIn(viewer: Viewer, _pipeline: Pipeline): boolean {
  return canWriteDeal(viewer) || viewer.role === "finance";
}

// Finance may turn an enquiry they only read into an HRDC deal (22 Dec 2026,
// Zixuan). Replying, assigning and closing stay with the enquiry's team.
export function hrdcConvertOnly(viewer: Viewer): boolean {
  return viewer.role === "finance";
}

// The "HRDC claim submitted" and "Money in" ticks.
export function canConfirmHrdcMoney(viewer: Viewer): boolean {
  return viewer.role === "super_admin" || viewer.role === "finance";
}
