import type postgres from "postgres";
import { permissionFor, type Viewer } from "../auth/permissions.ts";

// "My tasks", for the Tasks list and Home alike. Expects task as `t`. A
// match_payment task the system made has no assignee: it is in the list of
// every role that may match a payment (super admin, finance, operations;
// Zixuan, 24 Dec 2026) until it is done or one of them takes it.
export function mineSql(sql: postgres.Sql, viewer: Viewer) {
  return permissionFor(viewer, "payment", "write").allowed
    ? sql`(t.assigned_user_id = ${viewer.id}
           OR (t.type = 'match_payment' AND t.assigned_user_id IS NULL))`
    : sql`t.assigned_user_id = ${viewer.id}`;
}
