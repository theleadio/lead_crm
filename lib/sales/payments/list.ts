import type { Role } from "../auth/roles.ts";
import { formatDateRange } from "../../format/date.ts";
import { db } from "../sql.ts";

// The Payments screen (build plan §3, phase 2b): a read-only list of the CRM's
// `payment` rows. It changes nothing. Recording a manual payment stays in the
// CRM's enrolment screen, and matching an unmatched Stripe payment (§11.3) is
// built in lead_crm (branch feat/match-payment), so this screen links there.
//
// Who sees what follows the CRM's permission table (lead_crm
// lib/auth/permissions.ts, spec §6): super_admin, management, operations and
// finance see every payment; sales only payments on deals they own (footnote ²);
// marketing, support and part_time none.

const ALL: readonly Role[] = [
  "super_admin",
  "management",
  "operations",
  "finance",
];
export const canSeePayments = (role: Role) =>
  ALL.includes(role) || role === "sales";
const seesOwnDealsOnly = (role: Role) => role === "sales";

export const PAYMENT_VIEWS = ["all", "unmatched", "refunds"] as const;
export type PaymentView = (typeof PAYMENT_VIEWS)[number];
export const isPaymentView = (v: unknown): v is PaymentView =>
  PAYMENT_VIEWS.includes(v as PaymentView);

export const PAGE_SIZE = 50;

export type PaymentRow = {
  id: string;
  paidAt: Date | null;
  createdAt: Date;
  amountMyr: string;
  refundedMyr: string;
  method: string;
  status: string;
  matched: boolean;
  personId: string | null;
  personName: string | null;
  personEmail: string | null;
  enrolmentId: string | null;
  dealId: string | null;
  classCode: string | null;
  // The class as people read it, from the class's own fields (22 Dec, Dr
  // Lau): course name, then "16 Jan 2027 · 中文 · Johor Bahru".
  className: string | null;
  classDetail: string | null;
  reference: string | null;
  notes: string | null;
  openMatchTaskId: string | null;
  // On a TEST-... class: a test payment, not revenue (as Reports, PR 220).
  isTest: boolean;
  // Recorded more than an hour after it was paid: a late arrival, such as a
  // SalesProcess charge linked by the 2:30 AM nightly check.
  addedLate: boolean;
};

export type PaymentSummary = {
  receivedThisMonthMyr: string;
  receivedThisMonthCount: number;
  refundedThisMonthMyr: string;
  refundedThisMonthCount: number;
  unmatchedCount: number;
  unmatchedMyr: string;
};

type Viewer = { id: string; role: Role };

// The person is the enrolment's, else the deal's. A payment can carry both
// (the webhook sets the enrolment's deal); the enrolment wins, as in the CRM.
function scope(viewer: Viewer) {
  const sql = db();
  return seesOwnDealsOnly(viewer.role)
    ? sql`AND d.owner_user_id = ${viewer.id}`
    : sql``;
}

function viewFilter(view: PaymentView) {
  const sql = db();
  if (view === "unmatched") return sql`AND p.match_status = 'unmatched'`;
  if (view === "refunds") return sql`AND p.refunded_amount_myr > 0`;
  return sql``;
}

// Search by payer name, email, class code, Stripe id or reference. ILIKE with
// the wildcards escaped, so a typed % or _ is matched literally.
function searchFilter(q: string) {
  const sql = db();
  const t = q.trim();
  if (!t) return sql``;
  const like = `%${t.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  return sql`AND (per.full_name ILIKE ${like} OR per.email ILIKE ${like}
              OR c.code ILIKE ${like} OR p.reference_no ILIKE ${like}
              OR p.stripe_payment_intent_id ILIKE ${like}
              OR p.stripe_checkout_session_id ILIKE ${like})`;
}

// Spec §7 sort=: an allow-list; `-` is descending. Default is newest paid
// first. Ties break on id, so paging is stable.
export const PAYMENT_SORTS = [
  "paid",
  "-paid",
  "who",
  "-who",
  "for",
  "-for",
  "method",
  "-method",
  "status",
  "-status",
  "amount",
  "-amount",
] as const;
export type PaymentSort = (typeof PAYMENT_SORTS)[number];

export function isPaymentSort(v: unknown): v is PaymentSort {
  return (
    typeof v === "string" && (PAYMENT_SORTS as readonly string[]).includes(v)
  );
}

function paymentOrderSql(sort: PaymentSort | undefined) {
  const sql = db();
  const dir = sort?.startsWith("-") ? sql`DESC` : sql`ASC`;
  const tie = sql`coalesce(p.paid_at, p.created_at) DESC, p.id`;
  switch (sort?.replace("-", "")) {
    case "paid":
      return sql`ORDER BY coalesce(p.paid_at, p.created_at) ${dir}, p.id`;
    case "who":
      return sql`ORDER BY lower(per.full_name) ${dir} NULLS LAST, ${tie}`;
    case "for":
      return sql`ORDER BY c.code ${dir} NULLS LAST, ${tie}`;
    case "method":
      return sql`ORDER BY p.method ${dir}, ${tie}`;
    case "status":
      return sql`ORDER BY p.status ${dir}, ${tie}`;
    case "amount":
      return sql`ORDER BY p.amount_myr ${dir}, ${tie}`;
    default:
      return sql`ORDER BY coalesce(p.paid_at, p.created_at) DESC, p.id`;
  }
}

export async function listPayments(
  viewer: Viewer,
  opts: {
    view: PaymentView;
    q?: string;
    page?: number;
    sort?: PaymentSort;
    // Only payments the CRM recorded after this time, newest recorded first
    // (the "New since your last visit" box). Not paged: at most PAGE_SIZE.
    recordedAfter?: Date;
    // false: the caller writes the audit rows itself (auditViews), so a page
    // that shows two lists writes one insert, not two.
    audit?: boolean;
  },
): Promise<{ rows: PaymentRow[]; hasMore: boolean }> {
  if (!canSeePayments(viewer.role)) return { rows: [], hasMore: false };
  const sql = db();
  const page = opts.recordedAfter ? 1 : Math.max(1, Math.floor(opts.page ?? 1));
  const recorded = opts.recordedAfter
    ? sql`AND p.created_at > ${opts.recordedAfter}`
    : sql``;
  const order = opts.recordedAfter
    ? sql`ORDER BY p.created_at DESC, p.id`
    : paymentOrderSql(opts.sort);
  const rows = await sql`
    SELECT p.id, p.paid_at, p.created_at, p.amount_myr::text AS amount_myr,
           p.refunded_amount_myr::text AS refunded_myr, p.method, p.status,
           p.match_status, p.enrolment_id, p.reference_no, p.notes,
           coalesce(p.deal_id, e.deal_id) AS deal_id,
           per.id AS person_id, per.full_name, per.email, c.code AS class_code,
           co.name_en AS course_name, c.start_date::text AS start_date,
           c.end_date::text AS end_date, c.language, c.mode, c.city,
           (p.paid_at IS NOT NULL
             AND p.created_at > p.paid_at + interval '1 hour') AS added_late,
           (SELECT t.id FROM task t
             WHERE t.payment_id = p.id AND t.type = 'match_payment'
               AND t.done_at IS NULL
             ORDER BY t.created_at LIMIT 1) AS open_task_id
    FROM payment p
    LEFT JOIN enrolment e ON e.id = p.enrolment_id
    LEFT JOIN deal d ON d.id = coalesce(p.deal_id, e.deal_id)
    LEFT JOIN person per ON per.id = coalesce(e.person_id, d.person_id)
    LEFT JOIN class c ON c.id = e.class_id
    LEFT JOIN course co ON co.id = c.course_id
    WHERE true ${scope(viewer)} ${viewFilter(opts.view)}
          ${searchFilter(opts.q ?? "")} ${recorded}
    ${order}
    LIMIT ${PAGE_SIZE + 1} OFFSET ${(page - 1) * PAGE_SIZE}`;

  const shown = rows.slice(0, PAGE_SIZE);
  if (opts.audit !== false)
    await auditViews(
      viewer,
      shown.map((r) => r.id as string),
    );

  return {
    hasMore: rows.length > PAGE_SIZE,
    rows: shown.map((r) => ({
      id: r.id as string,
      paidAt: (r.paid_at as Date | null) ?? null,
      createdAt: r.created_at as Date,
      amountMyr: r.amount_myr as string,
      refundedMyr: r.refunded_myr as string,
      method: r.method as string,
      status: r.status as string,
      matched: r.match_status === "matched",
      personId: (r.person_id as string | null) ?? null,
      personName: (r.full_name as string | null) ?? null,
      personEmail: (r.email as string | null) ?? null,
      enrolmentId: (r.enrolment_id as string | null) ?? null,
      dealId: (r.deal_id as string | null) ?? null,
      classCode: (r.class_code as string | null) ?? null,
      className: (r.course_name as string | null) ?? null,
      classDetail: r.start_date
        ? classDetail({
            start: r.start_date as string,
            end: (r.end_date as string | null) ?? (r.start_date as string),
            language: r.language as string | null,
            mode: r.mode as string | null,
            city: r.city as string | null,
          })
        : null,
      reference: (r.reference_no as string | null) ?? null,
      notes: (r.notes as string | null) ?? null,
      openMatchTaskId: (r.open_task_id as string | null) ?? null,
      isTest: ((r.class_code as string | null) ?? "").startsWith("TEST-"),
      addedLate: r.added_late === true,
    })),
  };
}

// "16 Jan 2027 · 中文 · Johor Bahru": the dates, the language and where.
export function classDetail(c: {
  start: string;
  end: string;
  language: string | null;
  mode: string | null;
  city: string | null;
}): string {
  const where = c.mode === "online" ? "Online" : c.city?.trim() || null;
  return [
    formatDateRange(c.start, c.end),
    c.language === "zh" ? "中文" : c.language === "en" ? "English" : null,
    where,
  ]
    .filter(Boolean)
    .join(" · ");
}

// §6: every sight of a payment record is audit-logged, as the CRM's
// enrolment screen does per payment. One insert per page, not one per row.
export async function auditViews(viewer: Viewer, ids: string[]): Promise<void> {
  const unique = [...new Set(ids)];
  if (!unique.length) return;
  await db()`
    INSERT INTO audit_log (user_id, action, entity, entity_id)
    SELECT ${viewer.id}, 'view', 'payment', id
    FROM unnest(${unique}::uuid[]) AS id`;
}

// Totals for the tiles above the list, in Malaysia time months. "Received"
// counts money that arrived (succeeded, or later refunded in part or full),
// leaving out test classes (TEST-...) as Reports does; refunds count by when
// they were last refunded.
export async function paymentSummary(
  viewer: Viewer,
  now: Date = new Date(),
): Promise<PaymentSummary> {
  const empty = {
    receivedThisMonthMyr: "0.00",
    receivedThisMonthCount: 0,
    refundedThisMonthMyr: "0.00",
    refundedThisMonthCount: 0,
    unmatchedCount: 0,
    unmatchedMyr: "0.00",
  };
  if (!canSeePayments(viewer.role)) return empty;
  const sql = db();
  const [s] = await sql`
    WITH bounds AS (
      SELECT date_trunc('month', ${now}::timestamptz AT TIME ZONE 'Asia/Kuala_Lumpur')
               AT TIME ZONE 'Asia/Kuala_Lumpur' AS start
    ), scoped AS (
      SELECT p.*, coalesce(c.code, '') LIKE 'TEST-%' AS is_test,
             -- AI365 money nobody has matched yet may already be typed in by
             -- hand (scripts/ai365), so it is not "received" until matched.
             p.match_status = 'unmatched'
               AND coalesce(p.notes, '') LIKE 'AI365 charge %' AS ai365_unconfirmed
      FROM payment p
      LEFT JOIN enrolment e ON e.id = p.enrolment_id
      LEFT JOIN deal d ON d.id = coalesce(p.deal_id, e.deal_id)
      LEFT JOIN class c ON c.id = e.class_id
      WHERE true ${scope(viewer)}
    )
    SELECT
      coalesce(sum(amount_myr) FILTER (
        WHERE status IN ('succeeded','refunded','partially_refunded')
          AND NOT is_test AND NOT ai365_unconfirmed
          AND coalesce(paid_at, created_at) >= (SELECT start FROM bounds)
          AND coalesce(paid_at, created_at) <= ${now}), 0)::numeric(12,2)::text
        AS received,
      count(*) FILTER (
        WHERE status IN ('succeeded','refunded','partially_refunded')
          AND NOT is_test AND NOT ai365_unconfirmed
          AND coalesce(paid_at, created_at) >= (SELECT start FROM bounds)
          AND coalesce(paid_at, created_at) <= ${now})::int AS received_count,
      count(*) FILTER (WHERE refunded_at >= (SELECT start FROM bounds)
          AND refunded_at <= ${now})::int AS refunded_count,
      coalesce(sum(refunded_amount_myr) FILTER (
        WHERE refunded_at >= (SELECT start FROM bounds)
          AND refunded_at <= ${now}), 0)::numeric(12,2)::text AS refunded,
      count(*) FILTER (WHERE match_status = 'unmatched'
                         AND status = 'succeeded')::int AS unmatched_count,
      coalesce(sum(amount_myr) FILTER (WHERE match_status = 'unmatched'
                         AND status = 'succeeded'), 0)::numeric(12,2)::text
        AS unmatched_myr
    FROM scoped`;
  return {
    receivedThisMonthMyr: s.received as string,
    receivedThisMonthCount: s.received_count as number,
    refundedThisMonthMyr: s.refunded as string,
    refundedThisMonthCount: s.refunded_count as number,
    unmatchedCount: s.unmatched_count as number,
    unmatchedMyr: s.unmatched_myr as string,
  };
}

// Money received per Malaysia day over the last `days` days (today last), for
// the trend line on Home. Same rule as "received" above, same scope.
export async function receivedByDay(
  viewer: Viewer,
  days = 7,
  now: Date = new Date(),
): Promise<{ day: string; myr: number; count: number }[]> {
  if (!canSeePayments(viewer.role)) return [];
  const sql = db();
  const rows = await sql`
    WITH d AS (
      SELECT generate_series(
        (${now}::timestamptz AT TIME ZONE 'Asia/Kuala_Lumpur')::date - ${days - 1}::int,
        (${now}::timestamptz AT TIME ZONE 'Asia/Kuala_Lumpur')::date,
        interval '1 day')::date AS day
    ), paid AS (
      SELECT (coalesce(p.paid_at, p.created_at) AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS day,
             p.amount_myr
      FROM payment p
      LEFT JOIN enrolment e ON e.id = p.enrolment_id
      LEFT JOIN deal d ON d.id = coalesce(p.deal_id, e.deal_id)
      LEFT JOIN class tcl ON tcl.id = e.class_id
      WHERE coalesce(tcl.code, '') NOT LIKE 'TEST-%'
        AND p.status IN ('succeeded','refunded','partially_refunded')
        -- Unmatched AI365 money is not counted until matched (see above).
        AND NOT (p.match_status = 'unmatched'
                 AND coalesce(p.notes, '') LIKE 'AI365 charge %')
        AND coalesce(p.paid_at, p.created_at) <= ${now}
        AND coalesce(p.paid_at, p.created_at)
            >= ${new Date(now.getTime() - (days + 1) * 86_400_000)}
        ${scope(viewer)}
    )
    SELECT d.day::text AS day, coalesce(sum(paid.amount_myr), 0)::float8 AS myr,
           count(paid.amount_myr)::int AS count
    FROM d LEFT JOIN paid ON paid.day = d.day
    GROUP BY d.day ORDER BY d.day`;
  return rows.map((r) => ({
    day: r.day as string,
    myr: r.myr as number,
    count: r.count as number,
  }));
}
