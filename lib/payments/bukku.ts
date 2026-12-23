// Sends each succeeded payment to the finance webhook that feeds Bukku, once.
// SalesProcess ("GHLto bukku" workflow) does this today for its own payments and
// stops on 31 Dec 2026; this replaces it for payments the CRM records.
//
// OFF unless BUKKU_WEBHOOK_URL, BUKKU_WEBHOOK_SECRET and BUKKU_SINCE are all set.
// The address and secret are read from settings only; nothing here prints them.
//
// Not sent, ever: payments before BUKKU_SINCE (so history is not re-sent), the
// ones copied in from SalesProcess's own Stripe charges (SalesProcess sent
// those itself), payments of TEST- classes, and methods not in BUKKU_METHODS
// (default: the two Stripe ones). Each payment has one payment_bukku row, taken
// BEFORE the request, so a retry never sends one twice.
//
// UNCONFIRMED: the exact field names the webhook expects. The mapping below is
// a placeholder with the fields SalesProcess is known to send (transaction id,
// location id, email, name, contact id, total, secret); BUKKU_FIELD_MAP (JSON)
// overrides any name without a code change. Check it against the SalesProcess
// workflow before switching on.
import { db } from "../sql.ts";

export type BukkuEnv = Record<string, string | undefined>;

export type BukkuConfig = {
  url: string;
  secret: string;
  since: Date;
  methods: string[];
  fields: Record<FieldKey, string>;
  locationId: string | null;
};

export const FIELD_KEYS = [
  "transactionId",
  "locationId",
  "email",
  "name",
  "contactId",
  "total",
  "secret",
] as const;
type FieldKey = (typeof FIELD_KEYS)[number];

const DEFAULT_FIELDS: Record<FieldKey, string> = {
  transactionId: "transactionId",
  locationId: "locationId",
  email: "email",
  name: "name",
  contactId: "contactId",
  total: "total",
  secret: "secret",
};

export function bukkuConfig(env: BukkuEnv): BukkuConfig | null {
  const url = env.BUKKU_WEBHOOK_URL?.trim();
  const secret = env.BUKKU_WEBHOOK_SECRET?.trim();
  const since = env.BUKKU_SINCE ? new Date(env.BUKKU_SINCE) : null;
  if (!url || !secret || !since || Number.isNaN(since.getTime())) return null;
  const fields = { ...DEFAULT_FIELDS };
  if (env.BUKKU_FIELD_MAP) {
    try {
      const m = JSON.parse(env.BUKKU_FIELD_MAP) as Record<string, unknown>;
      for (const k of FIELD_KEYS)
        if (typeof m[k] === "string") fields[k] = m[k];
    } catch {
      return null; // a broken map is a stop, not a guess
    }
  }
  return {
    url,
    secret,
    since,
    methods: (env.BUKKU_METHODS ?? "stripe_card,stripe_fpx")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    fields,
    locationId: env.BUKKU_LOCATION_ID?.trim() || null,
  };
}

export type PendingPayment = {
  id: string;
  amountMyr: string;
  email: string | null;
  name: string | null;
};

// Payments waiting to be sent: oldest first, a small batch per run.
export async function pendingPayments(
  cfg: BukkuConfig,
  limit = 20,
): Promise<PendingPayment[]> {
  const rows = await db()`
    SELECT p.id, p.amount_myr::text AS amount, per.email, per.full_name
    FROM payment p
    LEFT JOIN enrolment e ON e.id = p.enrolment_id
    LEFT JOIN person per ON per.id = e.person_id
    LEFT JOIN class c ON c.id = e.class_id
    WHERE p.status = 'succeeded'
      AND p.match_status = 'matched'
      AND p.created_at >= ${cfg.since}
      AND p.method = ANY(${cfg.methods})
      AND COALESCE(p.notes, '') NOT LIKE 'SalesProcess charge%'
      AND COALESCE(c.code, '') NOT ILIKE 'test-%'
      AND NOT EXISTS (SELECT 1 FROM payment_bukku b WHERE b.payment_id = p.id)
    ORDER BY p.created_at
    LIMIT ${limit}`;
  return rows.map((r) => ({
    id: r.id as string,
    amountMyr: r.amount as string,
    email: (r.email as string | null) ?? null,
    name: (r.full_name as string | null) ?? null,
  }));
}

export function buildPayload(
  cfg: BukkuConfig,
  p: PendingPayment,
): Record<string, string | number | null> {
  const f = cfg.fields;
  return {
    [f.transactionId]: p.id,
    [f.locationId]: cfg.locationId,
    [f.email]: p.email,
    [f.name]: p.name,
    // The CRM has no SalesProcess contact id for its own buyers.
    [f.contactId]: null,
    [f.total]: Number(p.amountMyr),
    [f.secret]: cfg.secret,
  };
}

export type SendFetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string },
) => Promise<{ status: number }>;

export type BukkuResult = {
  enabled: boolean;
  sent: number;
  failed: number;
  stuck: number; // sent, answer unknown: never resent by itself
};

// Takes the payment's turn first (one INSERT, so two runs cannot both win),
// then sends. A definite refusal (an HTTP answer that is not 2xx) is retried up
// to 3 times on later runs; an unknown outcome (the request itself threw) stays
// 'sending' and is only counted.
export async function runBukku(
  env: BukkuEnv,
  fetchFn: SendFetch = (u, i) => fetch(u, i),
): Promise<BukkuResult> {
  const cfg = bukkuConfig(env);
  const out: BukkuResult = {
    enabled: cfg !== null,
    sent: 0,
    failed: 0,
    stuck: 0,
  };
  if (!cfg) return out;
  const sql = db();
  // Definite failures with attempts left go first, by being deleted from the
  // "already taken" set: flip them back to a retry below.
  const retry = await sql`
    SELECT p.id, p.amount_myr::text AS amount, per.email, per.full_name
    FROM payment_bukku b
    JOIN payment p ON p.id = b.payment_id
    LEFT JOIN enrolment e ON e.id = p.enrolment_id
    LEFT JOIN person per ON per.id = e.person_id
    WHERE b.status = 'failed' AND b.attempts < 3
    ORDER BY b.updated_at LIMIT 10`;
  const batch: { p: PendingPayment; retry: boolean }[] = [
    ...retry.map((r) => ({
      p: {
        id: r.id as string,
        amountMyr: r.amount as string,
        email: (r.email as string | null) ?? null,
        name: (r.full_name as string | null) ?? null,
      },
      retry: true,
    })),
    ...(await pendingPayments(cfg)).map((p) => ({ p, retry: false })),
  ];
  for (const { p, retry: isRetry } of batch) {
    let claimed: readonly unknown[];
    if (isRetry) {
      claimed = await sql`
        UPDATE payment_bukku SET status = 'sending', attempts = attempts + 1,
                                 updated_at = now()
        WHERE payment_id = ${p.id} AND status = 'failed' AND attempts < 3
        RETURNING payment_id`;
    } else {
      claimed = await sql`
        INSERT INTO payment_bukku (payment_id, status) VALUES (${p.id}, 'sending')
        ON CONFLICT (payment_id) DO NOTHING RETURNING payment_id`;
    }
    if (claimed.length !== 1) continue; // another run has it
    let status: number | null = null;
    try {
      const res = await fetchFn(cfg.url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildPayload(cfg, p)),
      });
      status = res.status;
    } catch {
      status = null;
    }
    if (status === null) {
      out.stuck++; // stays 'sending'
      continue;
    }
    const ok = status >= 200 && status < 300;
    await sql`
      UPDATE payment_bukku
      SET status = ${ok ? "sent" : "failed"}, http_status = ${status},
          updated_at = now()
      WHERE payment_id = ${p.id}`;
    if (ok) out.sent++;
    else out.failed++;
  }
  return out;
}
