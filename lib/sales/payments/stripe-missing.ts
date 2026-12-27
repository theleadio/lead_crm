import type { Role } from "../auth/roles.ts";
import { db } from "../sql.ts";

// "In Stripe, not in the CRM" on Payments (22 Dec 2026). Not every Stripe
// payment reaches the CRM: CRM payment pages arrive by webhook within
// seconds, but a SalesProcess card payment is a plain charge that only the
// nightly check (02:30 MYT, stripe-charges-nightly) links, and only when it
// matches one sign-up exactly. So "I got a payment from Stripe" can show
// nothing in the CRM. This lists Stripe's successful charges of the last few
// days that no CRM payment holds, so the gap is visible.
//
// Read-only: it writes nothing and links nothing. One Stripe request (no
// database connection is held while it runs), then one database query.
// Seen only by the roles that see every payment; sales see their own deals'
// payments and nothing from Stripe directly.

type Viewer = { id: string; role: Role };

const ALL_ROLES: readonly Role[] = [
  "super_admin",
  "management",
  "operations",
  "finance",
];
export const canSeeStripeGap = (role: Role) => ALL_ROLES.includes(role);

export const GAP_DAYS = 7;
const LIMIT = 100;
const TIMEOUT_MS = 8_000;
const WINDOW_MS = 10 * 60_000;

export type StripeCharge = {
  id: string;
  created: number;
  amount: number;
  amount_refunded: number;
  currency: string;
  status: string;
  paid: boolean;
  livemode?: boolean;
  payment_intent: string | null;
  description: string | null;
  receipt_email: string | null;
  billing_details?: { email?: string | null; name?: string | null } | null;
  metadata?: Record<string, string> | null;
};

export type GapRow = {
  chargeId: string;
  paidAt: Date;
  amount: string;
  currency: string;
  refunded: boolean;
  description: string | null;
  payer: string | null;
  email: string | null;
  // SalesProcess puts its own ids in the charge metadata.
  salesProcess: boolean;
  // Stripe's own page for the payment.
  stripeUrl: string;
};

export type GapResult =
  | { ok: true; rows: GapRow[]; checked: number; more: boolean; days: number }
  | { ok: false; reason: "no_key" | "stripe_error" };

const isSalesProcess = (c: StripeCharge) =>
  Boolean(c.metadata?.altId || c.metadata?.contactId || c.metadata?.orderId);

// Stripe ids are letters, digits and _; anything else is not put in a link.
const safeId = (s: string | null | undefined) =>
  s && /^[A-Za-z0-9_]+$/.test(s) ? s : null;

export function stripeUrl(c: StripeCharge): string {
  const id = safeId(c.payment_intent) ?? safeId(c.id) ?? "";
  return `https://dashboard.stripe.com/${c.livemode === false ? "test/" : ""}payments/${id}`;
}

export async function fetchRecentCharges(opts: {
  secretKey: string;
  now?: Date;
  fetchImpl?: typeof fetch;
}): Promise<{ charges: StripeCharge[]; more: boolean }> {
  const now = opts.now ?? new Date();
  const url = new URL("https://api.stripe.com/v1/charges");
  url.searchParams.set("limit", String(LIMIT));
  url.searchParams.set(
    "created[gte]",
    String(Math.floor(now.getTime() / 1000) - GAP_DAYS * 86_400),
  );
  const res = await (opts.fetchImpl ?? fetch)(url, {
    headers: { authorization: `Bearer ${opts.secretKey}` },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Stripe charges list failed: ${res.status}`);
  const body = (await res.json()) as {
    data?: StripeCharge[];
    has_more?: boolean;
  };
  return { charges: body.data ?? [], more: body.has_more === true };
}

// Which of these charges a CRM payment already holds: by payment intent (the
// webhook and the nightly check both store it), or by the charge id the
// nightly check writes in the notes ("SalesProcess charge ch_...").
export async function chargesInCrm(
  charges: StripeCharge[],
): Promise<Set<string>> {
  if (!charges.length) return new Set();
  const intents = charges
    .map((c) => c.payment_intent)
    .filter(Boolean) as string[];
  const notes = charges.map((c) => `SalesProcess charge ${c.id}`);
  const rows = await db()`
    SELECT stripe_payment_intent_id AS pi, notes FROM payment
    WHERE stripe_payment_intent_id = ANY(${intents}::text[])
       OR notes = ANY(${notes}::text[])`;
  const pis = new Set(rows.map((r) => r.pi as string | null).filter(Boolean));
  const ns = new Set(rows.map((r) => r.notes as string | null).filter(Boolean));
  const found = new Set(
    charges
      .filter(
        (c) =>
          (c.payment_intent && pis.has(c.payment_intent)) ||
          ns.has(`SalesProcess charge ${c.id}`),
      )
      .map((c) => c.id),
  );
  // 27 Dec 2026: a payment recorded from SalesProcess's own records carries
  // neither the intent nor the note, so its charge showed as missing. Second
  // look, only for charges still open: a CRM payment of the same amount,
  // paid within 10 minutes, whose person (or the booker) has the payer's
  // email. Each CRM payment answers one charge, never two. A charge with no
  // email at all is not matched this way: it stays listed.
  const open = charges.filter(
    (c) => !found.has(c.id) && c.status === "succeeded" && c.paid,
  );
  if (!open.length) return found;
  const from = new Date(
    Math.min(...open.map((c) => c.created)) * 1000 - WINDOW_MS,
  );
  const to = new Date(
    Math.max(...open.map((c) => c.created)) * 1000 + WINDOW_MS,
  );
  const cand = await db()`
    SELECT p.id, p.amount_myr::text AS amount, p.paid_at,
           lower(btrim(per.email)) AS e1, lower(btrim(bk.email)) AS e2
    FROM payment p
    LEFT JOIN enrolment en ON en.id = p.enrolment_id
    LEFT JOIN person per ON per.id = en.person_id
    LEFT JOIN person bk ON bk.id = en.booker_person_id
    WHERE p.paid_at BETWEEN ${from} AND ${to}
      AND p.status = 'succeeded'`;
  const used = new Set<string>();
  for (const c of open.sort((a, b) => a.created - b.created)) {
    const email = (c.billing_details?.email ?? c.receipt_email ?? "")
      .trim()
      .toLowerCase();
    if (!email) continue;
    const amount = (c.amount / 100).toFixed(2);
    const hit = cand.find(
      (r) =>
        !used.has(r.id as string) &&
        r.amount === amount &&
        Math.abs((r.paid_at as Date).getTime() - c.created * 1000) <=
          WINDOW_MS &&
        (r.e1 === email || r.e2 === email),
    );
    if (hit) {
      used.add(hit.id as string);
      found.add(c.id);
    }
  }
  return found;
}

// Successful charges only: a failed card attempt is not money.
export function gapRows(charges: StripeCharge[], inCrm: Set<string>): GapRow[] {
  return charges
    .filter((c) => c.status === "succeeded" && c.paid && !inCrm.has(c.id))
    .sort((a, b) => b.created - a.created)
    .map((c) => ({
      chargeId: c.id,
      paidAt: new Date(c.created * 1000),
      amount: (c.amount / 100).toFixed(2),
      currency: (c.currency ?? "").toUpperCase(),
      refunded: c.amount_refunded > 0,
      description: c.description,
      payer: c.billing_details?.name ?? null,
      email: c.billing_details?.email ?? c.receipt_email ?? null,
      salesProcess: isSalesProcess(c),
      stripeUrl: stripeUrl(c),
    }));
}

export async function stripeGap(
  viewer: Viewer,
  opts: { secretKey: string | null; now?: Date; fetchImpl?: typeof fetch },
): Promise<GapResult | null> {
  if (!canSeeStripeGap(viewer.role)) return null;
  if (!opts.secretKey) return { ok: false, reason: "no_key" };
  let got: { charges: StripeCharge[]; more: boolean };
  try {
    got = await fetchRecentCharges({
      secretKey: opts.secretKey,
      now: opts.now,
      fetchImpl: opts.fetchImpl,
    });
  } catch {
    return { ok: false, reason: "stripe_error" };
  }
  return gapFromCharges(got);
}

// The comparison alone, for a page that asked Stripe already (so the request
// ran while the database was read). One database query.
export async function gapFromCharges(got: {
  charges: StripeCharge[];
  more: boolean;
}): Promise<GapResult> {
  const inCrm = await chargesInCrm(got.charges);
  return {
    ok: true,
    rows: gapRows(got.charges, inCrm),
    checked: got.charges.length,
    more: got.more,
    days: GAP_DAYS,
  };
}
