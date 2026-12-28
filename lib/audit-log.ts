import { isUuid } from "./people/service.ts";
import { db } from "./sql.ts";

// Spec §9.16 audit log viewer, read side: the Settings "Audit log" tab
// (super_admin only, §6 and O13). Reads only; audit_log is append-only.

export const PAGE_SIZE = 50;

// Every action writeAudit() takes (lib/audit.ts), plus merge, erase and
// soft_delete from the DB functions (migration 002). soft_delete is how a
// person is deleted, so it reads "Deleted" and the Deleted filter covers it.
export const ACTION_LABELS: Record<string, string> = {
  create: "Created",
  update: "Updated",
  delete: "Deleted",
  export: "Exported",
  permission_change: "Permission changed",
  view: "Viewed",
  sign_in: "Signed in",
  sign_in_failed: "Sign-in failed",
  sign_out: "Signed out",
  permission_denied: "Permission denied",
  sso_handoff: "Opened another staff tool",
  sso_handoff_denied: "Refused another staff tool",
  merge: "Merged",
  erase: "Erased",
  soft_delete: "Deleted",
};

// The action filter's options: one "Deleted", which also matches soft_delete.
export const ACTION_OPTIONS = Object.entries(ACTION_LABELS)
  .filter(([a]) => a !== "soft_delete")
  .sort((x, y) => x[1].localeCompare(y[1]));

// The record kinds written on main (9 Dec). Also the record type filter's
// options; a kind not listed here still shows, through humanise().
export const ENTITY_LABELS: Record<string, string> = {
  app_user: "Staff user",
  automation: "Automation",
  automation_run: "Automation run",
  class: "Class",
  class_notice: "Class notice",
  company: "Company",
  company_membership: "Company membership",
  consent: "Consent",
  conversation: "Conversation",
  course: "Course",
  custom_value: "Custom value",
  deal: "Deal",
  email_campaign: "Email campaign",
  enquiry: "Enquiry",
  enquiry_category: "Enquiry category",
  enquiry_rule: "Enquiry rule",
  enquiry_settings: "Enquiry settings",
  global_section: "Global section",
  enrolment: "Enrolment",
  holiday: "Holiday",
  lost_reason: "Lost reason",
  payment: "Payment",
  person: "Person",
  site: "Site",
  site_image: "Site image",
  site_folder: "Site folder",
  site_page: "Site page",
  site_route: "Site route",
  site_template: "Site template",
  // A denied call names the §6 resource; Settings routes deny as "settings".
  settings: "Settings",
  social_media: "Social media account",
  social_post: "Social post",
  social_reply_rule: "Comment auto-reply",
  tag: "Tag",
  task: "Task",
  team_member: "Team member",
  workshop_goal: "Workshop goal",
};

// "sign_in_failed" and "fullName" both read as sentence case.
export function humanise(value: string): string {
  const words = value
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// Object.hasOwn, not `in` or a bare lookup: "constructor" is in every object.
export const actionLabel = (a: string) =>
  Object.hasOwn(ACTION_LABELS, a) ? ACTION_LABELS[a] : humanise(a);
export const entityLabel = (e: string) =>
  Object.hasOwn(ENTITY_LABELS, e) ? ENTITY_LABELS[e] : humanise(e);

export type AuditFilters = {
  userId: string | null;
  entity: string | null;
  action: string | null;
  // As picked (YYYY-MM-DD), for the date fields; "" when not set.
  fromDate: string;
  toDate: string;
  // The query bounds: at >= since, and at < until when until is set.
  since: Date;
  until: Date | null;
  page: number;
  // from is after to: the tab says so and lists nothing.
  datesReversed: boolean;
};

const DAY = 24 * 60 * 60 * 1000;
const one = (v: string | string[] | undefined) =>
  (Array.isArray(v) ? v[0] : v) ?? "";

// 00:00 Malaysia time (UTC+8, no DST) on a YYYY-MM-DD day, or null.
function mytMidnight(day: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const d = new Date(`${day}T00:00:00+08:00`);
  // Rejects 2026-02-31, which Date would roll into March.
  return Number.isNaN(d.getTime()) ||
    new Date(d.getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10) !==
      day
    ? null
    : d;
}

// The URL's filters, checked: anything not recognised is dropped rather
// than failing the page. No dates = the last 7 days up to now.
export function parseAuditFilters(
  params: Record<string, string | string[] | undefined>,
  now: Date = new Date(),
): AuditFilters {
  const user = one(params.user);
  const entity = one(params.entity);
  const action = one(params.action);
  const from = mytMidnight(one(params.from));
  const toStart = mytMidnight(one(params.to));
  const until = toStart && new Date(toStart.getTime() + DAY);
  const page = Number(one(params.page));
  return {
    userId: isUuid(user) ? user : null,
    entity: Object.hasOwn(ENTITY_LABELS, entity) ? entity : null,
    action: Object.hasOwn(ACTION_LABELS, action) ? action : null,
    fromDate: from ? one(params.from) : "",
    toDate: toStart ? one(params.to) : "",
    since: from ?? new Date((until ?? now).getTime() - 7 * DAY),
    until,
    page: Number.isInteger(page) && page > 1 ? page : 1,
    datesReversed: !!(from && toStart && from > toStart),
  };
}

export type AuditRow = {
  id: string;
  at: Date;
  who: string;
  action: string;
  entity: string | null;
  entityId: string | null;
  before: unknown;
  after: unknown;
  ip: string | null;
};

export async function listAuditLog(
  f: AuditFilters,
): Promise<{ rows: AuditRow[]; total: number }> {
  if (f.datesReversed) return { rows: [], total: 0 };
  const sql = db();
  const where = sql`
    WHERE a.at >= ${f.since}
    ${f.until ? sql`AND a.at < ${f.until}` : sql``}
    ${f.userId ? sql`AND a.user_id = ${f.userId}` : sql``}
    ${f.entity ? sql`AND a.entity = ${f.entity}` : sql``}
    ${
      f.action === "delete"
        ? sql`AND a.action IN ('delete', 'soft_delete')`
        : f.action
          ? sql`AND a.action = ${f.action}`
          : sql``
    }`;
  const [rows, [{ total }]] = await Promise.all([
    sql<AuditRow[]>`
      SELECT a.id, a.at, coalesce(u.full_name, 'System') AS who, a.action,
             a.entity, a.entity_id AS "entityId", a.before, a.after,
             host(a.ip) AS ip
      FROM audit_log a
      LEFT JOIN app_user u ON u.id = a.user_id
      ${where}
      ORDER BY a.at DESC, a.id DESC
      LIMIT ${PAGE_SIZE} OFFSET ${(f.page - 1) * PAGE_SIZE}`,
    sql<{ total: number }[]>`
      SELECT count(*)::int AS total FROM audit_log a ${where}`,
  ]);
  return { rows: [...rows], total };
}

// Record kinds with a CRM page. The table name comes from this map, never
// from the row; person, company and deal have soft delete. A merged person
// keeps deleted_at NULL but its page is not found, so it links to nothing.
const LINKABLE: Record<
  string,
  { path: string; softDelete: boolean; merges?: true }
> = {
  person: { path: "/people", softDelete: true, merges: true },
  company: { path: "/companies", softDelete: true },
  deal: { path: "/deals", softDelete: true },
  class: { path: "/classes", softDelete: false },
  course: { path: "/courses", softDelete: false },
  enrolment: { path: "/enrolments", softDelete: false },
  enquiry: { path: "/enquiries", softDelete: false },
};

// Row id -> link, for the page's rows whose record still exists and is not
// deleted. One primary-key query per linkable kind on the page.
export async function recordLinks(
  rows: Pick<AuditRow, "id" | "entity" | "entityId">[],
): Promise<Record<string, string>> {
  const sql = db();
  const byEntity = new Map<string, Set<string>>();
  for (const r of rows)
    if (r.entity && r.entityId && Object.hasOwn(LINKABLE, r.entity))
      byEntity.set(
        r.entity,
        (byEntity.get(r.entity) ?? new Set()).add(r.entityId),
      );
  const alive = new Set<string>();
  await Promise.all(
    [...byEntity].map(async ([entity, ids]) => {
      const found = await sql<{ id: string }[]>`
        SELECT id FROM ${sql(entity)} WHERE id = ANY(${[...ids]}::uuid[])
        ${LINKABLE[entity].softDelete ? sql`AND deleted_at IS NULL` : sql``}
        ${LINKABLE[entity].merges ? sql`AND merged_into_id IS NULL` : sql``}`;
      for (const { id } of found) alive.add(`${entity}:${id}`);
    }),
  );
  const links: Record<string, string> = {};
  for (const r of rows)
    if (r.entity && r.entityId && alive.has(`${r.entity}:${r.entityId}`))
      links[r.id] = `${LINKABLE[r.entity].path}/${r.entityId}`;
  return links;
}

export type FieldChange = { field: string; old?: string; new?: string };

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const show = (v: unknown) =>
  v === undefined ? undefined : typeof v === "string" ? v : JSON.stringify(v);

// What a row changed, as text: changed keys only when both sides are
// objects; every key as new (create) or old (delete) when only one side is
// there; one "Value" line for anything else, such as a list of ids.
export function changedFields(before: unknown, after: unknown): FieldChange[] {
  const b = before ?? undefined;
  const a = after ?? undefined;
  if (b === undefined && a === undefined) return [];
  if ((b === undefined || isObject(b)) && (a === undefined || isObject(a))) {
    const keys = [
      ...new Set([...Object.keys(b ?? {}), ...Object.keys(a ?? {})]),
    ];
    return keys
      .filter((k) => show(b?.[k]) !== show(a?.[k]))
      .map((k) => ({
        field: humanise(k),
        old: show(b?.[k]),
        new: show(a?.[k]),
      }));
  }
  return show(b) === show(a)
    ? []
    : [{ field: "Value", old: show(b), new: show(a) }];
}
