import { signLmsBody } from "./send.ts";

// CRM → LMS class provisioning: the CRM asks the LMS to create a class (an LMS
// cohort) and gets back its id, slug and code. Reverses the old direction,
// where the LMS made classes and the nightly sync (scripts/sync-lms.ts) pulled
// them in. Spec: docs/superpowers/specs/2026-12-03-crm-to-lms-class-provisioning.md
//
// The LMS endpoint is NOT confirmed to exist: the LMS repo is not available
// to this repo. Until the LMS team builds it, nothing here is called.
//
// Configuration (env):
//   LMS_HANDOFF_ENABLED  same switch as the enrolment notices (send.ts)
//   LMS_CLASSES_URL      e.g. https://class.thelead.io/api/crm/classes.
//                        Falls back to LMS_WEBHOOK_URL's origin + /api/crm/classes
//   LMS_HANDOFF_SECRET   the handoff secret, used to sign (never sent). Falls
//                        back to LMS_WEBHOOK_SECRET. NOT AI365_HANDOFF_SECRET.
// Signed exactly like the enrolment notices (x-lead-timestamp, x-lead-signature),
// so the LMS reuses one verifier. Never commit or log the secret.

export type ProvisionClassRequest = {
  // The CRM class id. The idempotency key: a retry with the same value never
  // makes a second cohort.
  clientRef: string;
  course: { id: string; code: string; name: string };
  // The CRM's own class code / tracking reference (optional). The LMS keeps it
  // as a reference and echoes it back; it never becomes the LMS code or slug.
  // The LMS generates its own id, slug and code.
  crmCode?: string;
  // Display name the LMS may build its slug from.
  name: string;
  startDate: string; // YYYY-MM-DD
  endDate: string;
  startTime?: string | null; // HH:MM
  endTime?: string | null;
  language: "en" | "zh";
  mode: "in_person" | "online" | "hybrid";
  venueName?: string | null;
  city?: string | null;
  capacity?: number;
};

export type ProvisionedClass = {
  // All three are made by the LMS, never by the CRM.
  id: string; // LMS cohort uuid -> class.lms_cohort_id
  slug: string; // LMS cohort slug
  code: string; // the LMS class code
  created: boolean; // false: this clientRef was already provisioned (replay)
};

export type ProvisionErrorCode =
  | "not_configured"
  | "bad_signature"
  | "invalid"
  | "course_not_found"
  | "idempotency_conflict"
  | "unavailable" // 429 / 5xx / network / timeout: safe to retry same clientRef
  | "bad_reply";

export class ProvisionError extends Error {
  readonly code: ProvisionErrorCode;
  readonly status: number | null;
  constructor(
    code: ProvisionErrorCode,
    status: number | null,
    message: string,
  ) {
    super(message);
    this.code = code;
    this.status = status;
  }
  get retryable() {
    return this.code === "unavailable";
  }
}

type Env = Record<string, string | undefined>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG = /^[a-z0-9][a-z0-9-]{0,79}$/i;
const TIMEOUT_MS = 15_000;

export function lmsClassesUrl(env: Env = process.env): string | null {
  const direct = (env.LMS_CLASSES_URL ?? "").trim();
  if (direct) return direct;
  try {
    return `${new URL((env.LMS_WEBHOOK_URL ?? "").trim()).origin}/api/crm/classes`;
  } catch {
    return null;
  }
}

const KNOWN: Record<string, ProvisionErrorCode> = {
  bad_signature: "bad_signature",
  invalid: "invalid",
  course_not_found: "course_not_found",
  idempotency_conflict: "idempotency_conflict",
};

// One call; no retry loop here. A caller retries only when `retryable`, with
// the same clientRef. Errors carry the status and the LMS error code, never
// the request body.
export async function provisionLmsClass(
  req: ProvisionClassRequest,
  env: Env = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<ProvisionedClass> {
  const url = lmsClassesUrl(env);
  const secret = (env.LMS_HANDOFF_SECRET ?? env.LMS_WEBHOOK_SECRET ?? "").trim();
  if (!url || !secret)
    throw new ProvisionError(
      "not_configured",
      null,
      "LMS_CLASSES_URL (or LMS_WEBHOOK_URL) and LMS_HANDOFF_SECRET must be set",
    );
  const body = JSON.stringify(req);
  const timestamp = Math.floor(Date.now() / 1000);
  let res: Response;
  try {
    res = await fetchImpl(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "idempotency-key": req.clientRef,
        "x-lead-timestamp": String(timestamp),
        "x-lead-signature": signLmsBody(body, secret, timestamp),
      },
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new ProvisionError("unavailable", null, "LMS did not answer");
  }
  const parsed = (await res.json().catch(() => ({}))) as {
    id?: unknown;
    slug?: unknown;
    code?: unknown;
    error?: { code?: unknown };
  };
  if (!res.ok) {
    const lmsCode = typeof parsed.error?.code === "string" ? parsed.error.code : "";
    const retry = res.status === 429 || res.status >= 500;
    throw new ProvisionError(
      retry ? "unavailable" : (KNOWN[lmsCode] ?? "invalid"),
      res.status,
      `LMS answered ${res.status}${lmsCode ? ` (${lmsCode})` : ""} to class provisioning`,
    );
  }
  const { id, slug, code } = parsed;
  if (
    typeof id !== "string" ||
    !UUID.test(id) ||
    typeof slug !== "string" ||
    !SLUG.test(slug) ||
    typeof code !== "string" ||
    !code.trim()
  )
    throw new ProvisionError(
      "bad_reply",
      res.status,
      "LMS reply lacked a valid id, slug and code",
    );
  return { id, slug, code: code.trim(), created: res.status === 201 };
}
