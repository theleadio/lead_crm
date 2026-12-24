import type { ZodError } from "zod";
import { clientIp, writeAudit } from "../audit.ts";
import type { Viewer } from "../auth/permissions.ts";
import { ROW_VERSION_HEADER } from "./version-headers.ts";

// Spec §7: every error returns the same shape so the client has one renderer.
export function apiError(
  status: number,
  code: string,
  message: string,
  details?: {
    fields?: Record<string, string>;
    existing?: { id: string; fullName: string };
    // §7.1: how many students a class change would reach, carried by the
    // 409 the 9.9 notice dialog answers.
    recipientCount?: number;
    // Sales routes add their own keys to the same error shape.
    [key: string]: unknown;
  },
) {
  return Response.json({ error: { code, message, ...details } }, { status });
}

// Spec §7 (v1.7): a PATCH carries the integer row version from the GET as
// If-Match. Missing, or anything that is not a positive whole number, is a
// 428 — never a save that skips the check.
export function readIfMatch(request: Request): number | null {
  // If-Match first; X-Row-Version when it is missing or unusable, because the
  // live site drops If-Match (lib/api/version-headers.ts).
  return (
    parseVersion(request.headers.get("If-Match")) ??
    parseVersion(request.headers.get(ROW_VERSION_HEADER))
  );
}

function parseVersion(raw: string | null): number | null {
  // Digits only: `Number()` would also take "1e3" and " 0x10", which no
  // client sends and which only hide a malformed header.
  const header = raw?.trim();
  if (!header || !/^\d+$/.test(header)) return null;
  const version = Number(header);
  return version >= 1 ? version : null;
}

// Field-level messages for forms (spec §9 cross-screen: field-level errors).
// §7 answers 400; the §9.15 Settings routes answer 422, as their specs say.
export function validationError(err: ZodError, status: 400 | 422 = 400) {
  const fields: Record<string, string> = {};
  for (const issue of err.issues) {
    const key = issue.path.join(".");
    if (key && !fields[key]) fields[key] = issue.message;
  }
  return apiError(
    status,
    "validation_failed",
    "Check the highlighted fields.",
    {
      fields,
    },
  );
}

// Spec §6 + §13: every 403 is audited and says what was denied and who can
// grant access. A failed audit insert must never turn a denial into a 500.
export async function forbidden(
  viewer: Pick<Viewer, "id">,
  request: Request,
  { what, resource }: { what: string; resource: string },
) {
  try {
    await writeAudit({
      userId: viewer.id,
      action: "permission_denied",
      entity: resource,
      entityId: null,
      before: null,
      after: { route: new URL(request.url).pathname, method: request.method },
      ip: clientIp(request.headers.get("x-forwarded-for")),
    });
  } catch (err) {
    console.error("permission_denied audit failed", err);
  }
  return apiError(
    403,
    "forbidden",
    `You don't have access to ${what}. Ask a super admin if you need it.`,
  );
}
