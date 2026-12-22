import type { Role } from "../auth/roles.ts";
import { db } from "../sql.ts";
import { canSeePayments } from "./list.ts";

// "New since your last visit" on Payments (Dr Lau, 22 Dec 2026): each person's
// last visit is kept in the database, so it is the same on phone and laptop.
// One app_setting row per person (key payments_seen:<app_user id>, value
// {"at": "<ISO time>"}), so no migration is needed.
//
// A payment is new when the CRM RECORDED it (payment.created_at) after the
// last visit, not when it was paid: a SalesProcess charge linked by the 2:30 AM
// nightly check was paid days before, and is still news.

type Viewer = { id: string; role: Role };

export const seenKey = (userId: string) => `payments_seen:${userId}`;

// On a first visit there is no last visit: the box shows the last 7 days.
export const FIRST_VISIT_DAYS = 7;

export async function lastSeen(viewer: Viewer): Promise<Date | null> {
  const [r] = await db()`
    SELECT value ->> 'at' AS at FROM app_setting
    WHERE key = ${seenKey(viewer.id)}`;
  const at = r?.at ? new Date(r.at as string) : null;
  return at && !Number.isNaN(at.getTime()) ? at : null;
}

// Moves the person's last visit to `at`, never backwards (two open tabs) and
// never into the future. One statement.
export async function markSeen(viewer: Viewer, at: Date, now = new Date()) {
  if (!canSeePayments(viewer.role)) return;
  const t = at.getTime() > now.getTime() ? now : at;
  if (Number.isNaN(t.getTime())) return;
  const value = { at: t.toISOString() };
  await db()`
    INSERT INTO app_setting (key, value, created_by, updated_by)
    VALUES (${seenKey(viewer.id)}, ${db().json(value)}, ${viewer.id}, ${viewer.id})
    ON CONFLICT (key) DO UPDATE
      SET value = excluded.value, updated_by = excluded.updated_by,
          updated_at = now()
      WHERE (app_setting.value ->> 'at')::timestamptz
            < (excluded.value ->> 'at')::timestamptz`;
}

// The red number beside Payments in the menu: payments recorded since this
// person's last visit (in the last 7 days if they never visited). One query,
// run with the page like the menu's other counts, never polled.
export async function newPaymentCount(
  viewer: Viewer,
  now = new Date(),
): Promise<number> {
  if (!canSeePayments(viewer.role)) return 0;
  const sql = db();
  const floor = new Date(now.getTime() - FIRST_VISIT_DAYS * 86_400_000);
  const own =
    viewer.role === "sales" ? sql`AND d.owner_user_id = ${viewer.id}` : sql``;
  const [r] = await sql`
    SELECT count(*)::int AS n
    FROM payment p
    LEFT JOIN enrolment e ON e.id = p.enrolment_id
    LEFT JOIN deal d ON d.id = coalesce(p.deal_id, e.deal_id)
    WHERE p.created_at > coalesce(
            (SELECT (value ->> 'at')::timestamptz FROM app_setting
             WHERE key = ${seenKey(viewer.id)}),
            ${floor}::timestamptz)
      ${own}`;
  return r.n as number;
}
