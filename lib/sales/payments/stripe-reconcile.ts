import { db } from "../sql.ts";
import {
  processStripeEvent,
  type StripeEvent,
  type StripeResult,
} from "./stripe-webhook.ts";

// Confirms paid Stripe Checkout Sessions WITHOUT the webhook: it asks Stripe
// itself (secret key, server to server) and feeds the answer through the same
// code the webhook uses (`processStripeEvent`), so a payment is recorded and
// the seat confirmed exactly as the webhook would have done it.
//
// Two callers:
//  - the buyer's return from checkout (/api/site/confirm, thank-you page):
//    `confirmSessionId`, one session;
//  - the reconcile job (scripts/stripe-reconcile.ts, every 10 minutes):
//    `reconcileRecent`, every paid session of the last few days.
//
// Idempotent with the webhook and with itself: `onPaid` returns "duplicate"
// when a payment already exists for the session or its payment intent, and
// the unique indexes (migration 009) stop two racing runs. The synthetic
// event id is `reconcile:<session id>`, so a real webhook delivery later
// (another event id) finds the payment and does nothing.
//
// Stripe calls (API reference, Checkout Sessions): GET /v1/checkout/sessions/{id}
// and GET /v1/checkout/sessions?limit=&created[gte]=&starting_after= (list
// objects carry `has_more`). Worth re-checking against the current Stripe docs.

const API = "https://api.stripe.com/v1";
export const SESSION_ID = /^cs_(live|test)_[A-Za-z0-9]{10,200}$/;

type Session = Record<string, unknown> & { id: string };
type Fetch = typeof fetch;

export type ConfirmOutcome =
  | { status: "confirmed"; result: StripeResult }
  | { status: "pending" } // Stripe says the session is not paid (yet)
  | { status: "unknown" }; // no such session, or Stripe could not be asked

export function eventFromSession(session: Session): StripeEvent {
  const created = Number(session.created);
  return {
    id: `reconcile:${session.id}`,
    type: "checkout.session.completed",
    created: Number.isFinite(created) && created > 0 ? created : undefined,
    data: { object: session },
  };
}

async function stripeGet(
  path: string,
  secretKey: string,
  fetchImpl: Fetch,
): Promise<{ status: number; body: Record<string, unknown> | null }> {
  const res = await fetchImpl(`${API}${path}`, {
    headers: { authorization: `Bearer ${secretKey}` },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) return { status: res.status, body: null };
  return {
    status: res.status,
    body: (await res.json()) as Record<string, unknown>,
  };
}

// Records one session if (and only if) Stripe says it is paid.
export async function confirmSession(
  session: Session,
  secretKey: string,
  fetchImpl: Fetch = fetch,
): Promise<ConfirmOutcome> {
  if (session.payment_status !== "paid") return { status: "pending" };
  const result = await processStripeEvent(eventFromSession(session), {
    secretKey,
    fetchImpl,
  });
  return { status: "confirmed", result };
}

// The buyer's return: look the session up at Stripe by id and confirm it.
// The id is only a lookup key; what counts is what Stripe answers.
export async function confirmSessionId(
  sessionId: string,
  secretKey: string,
  fetchImpl: Fetch = fetch,
): Promise<ConfirmOutcome> {
  if (!SESSION_ID.test(sessionId)) return { status: "unknown" };
  const r = await stripeGet(
    `/checkout/sessions/${encodeURIComponent(sessionId)}`,
    secretKey,
    fetchImpl,
  );
  if (!r.body || typeof r.body.id !== "string") return { status: "unknown" };
  return confirmSession(r.body as Session, secretKey, fetchImpl);
}

// Every Checkout Session created since `sinceSeconds` (unix), newest first,
// paged until Stripe says no more (or `maxPages`, a safety stop).
export async function listSessions(
  secretKey: string,
  sinceSeconds: number,
  fetchImpl: Fetch = fetch,
  maxPages = 20,
): Promise<Session[]> {
  const out: Session[] = [];
  let after: string | null = null;
  for (let page = 0; page < maxPages; page++) {
    const q = new URLSearchParams({
      limit: "100",
      "created[gte]": String(sinceSeconds),
    });
    if (after) q.set("starting_after", after);
    const r = await stripeGet(`/checkout/sessions?${q}`, secretKey, fetchImpl);
    if (!r.body) throw new Error(`Stripe session list failed: ${r.status}`);
    const data = (r.body.data as Session[] | undefined) ?? [];
    out.push(...data);
    if (!r.body.has_more || data.length === 0) break;
    after = data[data.length - 1].id;
  }
  return out;
}

export type ReconcileSummary = {
  sessions: number;
  paid: number;
  alreadyRecorded: number;
  recorded: number;
  unmatched: number;
  failed: { sessionId: string; message: string }[];
};

// Confirms every paid session from the last `sinceHours` that has no payment
// row yet. Never throws for one bad session: it is listed in `failed` and the
// rest go on. Logs (by the caller) carry session ids and counts only, never a
// name or email.
export async function reconcileRecent(
  secretKey: string,
  sinceHours: number,
  fetchImpl: Fetch = fetch,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): Promise<ReconcileSummary> {
  const sessions = await listSessions(
    secretKey,
    nowSeconds - Math.round(sinceHours * 3600),
    fetchImpl,
  );
  const s: ReconcileSummary = {
    sessions: sessions.length,
    paid: 0,
    alreadyRecorded: 0,
    recorded: 0,
    unmatched: 0,
    failed: [],
  };
  for (const session of sessions) {
    if (session.payment_status !== "paid") continue;
    s.paid++;
    const [have] = await db()`
      SELECT id FROM payment WHERE stripe_checkout_session_id = ${session.id}`;
    if (have) {
      s.alreadyRecorded++;
      continue;
    }
    try {
      const o = await confirmSession(session, secretKey, fetchImpl);
      if (o.status !== "confirmed") continue;
      if (o.result.kind === "recorded") {
        if (o.result.matched) s.recorded++;
        else s.unmatched++;
      } else if (o.result.kind === "duplicate") s.alreadyRecorded++;
    } catch (e) {
      s.failed.push({
        sessionId: session.id,
        message: e instanceof Error ? e.message : String(e),
      });
    }
  }
  return s;
}
