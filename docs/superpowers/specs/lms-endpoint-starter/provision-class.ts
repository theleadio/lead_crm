// STARTER for the LMS team: POST /api/crm/classes. Reference code, not part of
// the CRM app. Framework-neutral: wire `handleProvisionClass` into the LMS's
// route (Next.js route handler, Express, edge function) and give it a `Store`
// backed by the LMS database. Pure Node (node:crypto), no other dependency.
//
// What it does: verifies the handoff-secret signature, validates the body,
// makes the cohort ONCE per `clientRef`, and always answers with the
// LMS-generated { id, slug, code }. The CRM's own `crmCode` is stored and
// echoed as a reference only.
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

export type ProvisionBody = {
  clientRef: string;
  name: string;
  crmCode?: string;
  course: { id: string; code: string; name: string };
  startDate: string;
  endDate: string;
  startTime?: string | null;
  endTime?: string | null;
  language: "en" | "zh";
  mode: "in_person" | "online" | "hybrid";
  venueName?: string | null;
  city?: string | null;
  capacity?: number;
};

export type Cohort = { id: string; slug: string; code: string };

// The LMS implements these against its database. `findByClientRef` and
// `create` must be backed by a UNIQUE index on client_ref, so two parallel
// requests cannot both create.
export type Store = {
  findByClientRef(
    ref: string,
  ): Promise<(Cohort & { requestHash: string }) | null>;
  courseExists(course: { id: string; code: string }): Promise<boolean>;
  // Insert the cohort; the LMS decides id, slug (unique) and code.
  create(
    body: ProvisionBody,
    requestHash: string,
  ): Promise<Cohort>;
};

const MAX_SKEW_SECONDS = 300;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const sign = (secret: string, ts: string, raw: string) =>
  `v1=${createHmac("sha256", secret).update(`${ts}.${raw}`, "utf8").digest("hex")}`;

// `x-lead-signature` = v1=<hex HMAC-SHA256 of "<x-lead-timestamp>.<raw body>">.
export function verifySignature(
  raw: string,
  timestamp: string | null,
  signature: string | null,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): boolean {
  if (!secret || !timestamp || !signature || !/^\d+$/.test(timestamp))
    return false;
  if (Math.abs(nowSeconds - Number(timestamp)) > MAX_SKEW_SECONDS) return false;
  const a = Buffer.from(sign(secret, timestamp, raw));
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}

// Returns the first problem as a field name, or null when the body is fine.
export function validateBody(b: unknown): string | null {
  const o = b as Partial<ProvisionBody> | null;
  if (!o || typeof o !== "object") return "body";
  if (typeof o.clientRef !== "string" || !UUID.test(o.clientRef)) return "clientRef";
  if (typeof o.name !== "string" || !o.name.trim() || o.name.length > 200) return "name";
  if (o.crmCode !== undefined && (typeof o.crmCode !== "string" || o.crmCode.length > 80)) return "crmCode";
  if (!o.course || typeof o.course.id !== "string" || typeof o.course.code !== "string") return "course";
  if (typeof o.startDate !== "string" || !DATE.test(o.startDate)) return "startDate";
  if (typeof o.endDate !== "string" || !DATE.test(o.endDate) || o.endDate < o.startDate) return "endDate";
  for (const k of ["startTime", "endTime"] as const) {
    const v = o[k];
    if (v !== undefined && v !== null && !(typeof v === "string" && TIME.test(v))) return k;
  }
  if (o.language !== "en" && o.language !== "zh") return "language";
  if (!["in_person", "online", "hybrid"].includes(o.mode as string)) return "mode";
  if (o.capacity !== undefined && !(Number.isInteger(o.capacity) && o.capacity > 0)) return "capacity";
  return null;
}

// Same body, same hash. Key order must not matter, so hash the fields we use.
export function requestHash(b: ProvisionBody): string {
  const pick = [b.name, b.crmCode ?? "", b.course.id, b.startDate, b.endDate,
    b.startTime ?? "", b.endTime ?? "", b.language, b.mode, b.venueName ?? "",
    b.city ?? "", b.capacity ?? ""];
  return createHmac("sha256", "request-hash").update(JSON.stringify(pick)).digest("hex");
}

type Reply = { status: number; body: unknown };
const err = (status: number, code: string, message: string): Reply => ({
  status,
  body: { error: { code, message } },
});

export async function handleProvisionClass(
  raw: string,
  headers: { timestamp: string | null; signature: string | null; idempotencyKey?: string | null },
  deps: { secret: string; store: Store },
): Promise<Reply> {
  if (!deps.secret) return err(503, "not_configured", "Handoff secret not set.");
  if (!verifySignature(raw, headers.timestamp, headers.signature, deps.secret))
    return err(401, "bad_signature", "Signature check failed.");

  let body: ProvisionBody;
  try {
    body = JSON.parse(raw);
  } catch {
    return err(400, "invalid", "Body is not JSON.");
  }
  const bad = validateBody(body);
  if (bad) return err(400, "invalid", `Invalid field: ${bad}`);
  if (headers.idempotencyKey && headers.idempotencyKey !== body.clientRef)
    return err(400, "invalid", "idempotency-key must equal clientRef.");

  const hash = requestHash(body);
  const existing = await deps.store.findByClientRef(body.clientRef);
  if (existing) {
    if (existing.requestHash !== hash)
      return err(409, "idempotency_conflict", "clientRef was used with a different request.");
    return { status: 200, body: { id: existing.id, slug: existing.slug, code: existing.code } };
  }
  if (!(await deps.store.courseExists(body.course)))
    return err(404, "course_not_found", "No such course in the LMS.");
  const made = await deps.store.create(body, hash);
  return { status: 201, body: { id: made.id, slug: made.slug, code: made.code } };
}

// Example id/slug/code generation for a Store.create (adapt to LMS rules):
export const exampleCohort = (name: string, seq: number): Cohort => ({
  id: randomUUID(),
  slug: `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}-${seq}`.slice(0, 80),
  code: `LMS-${String(seq).padStart(4, "0")}`,
});
