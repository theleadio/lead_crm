import { createHash } from "node:crypto";
import type { Env } from "../public/guard.ts";

// The Stripe Checkout session (§8.3 step 4, §7.1's checkout-link route).
//
// §8.3 calls the session creation Shawn's code. Decided 26 Oct: it is built
// here behind one function so §10.4 is not blocked, and the same function
// serves his `POST /api/deals/:id/checkout-link` — which is why the input
// below knows nothing about a form, a visitor or a locale. Replacing this
// implementation is one file and one injected value (`PublicDeps.checkout`).
//
// Stripe's REST API over `fetch`, not the `stripe` package: one call does not
// earn a dependency, and the SDK's real value — webhook signature
// verification — lands on the webhook, which is his.

export type CheckoutInput = {
  dealId: string;
  enrolmentId: string;
  classId: string;
  // As the database gives it: numeric(12,2) as a string ("3200.00"). Never a
  // float — §4, and a rounding error here is money.
  amountMyr: string;
  productName: string;
  // The reservation's hold (§12.1). Stripe gets the same moment, so the seat
  // and the payment page die together.
  expiresAt: Date;
  successUrl: string;
  cancelUrl: string;
  // A Stripe promotion code id (promo_...), already checked by findPromotion.
  promotionCodeId?: string;
  // Card form inside our page (embedded Checkout) instead of Stripe's own
  // page. The value is Stripe's `ui_mode`. If Stripe refuses it the session is
  // made again as a normal hosted one, so a payment is never lost to this.
  embedded?: EmbeddedMode;
  // The other seats of a two-person or many-people order. The webhook confirms
  // them together with the buyer's seat when the one payment arrives.
  companionEnrolmentIds?: string[];
  // People charged the class price each (a many-people order): Stripe's page
  // shows the price once per person. amountMyr is still the whole amount.
  quantity?: number;
};

// Where the other seats of an order travel in the session's metadata. Stripe
// caps a value at 500 characters, so the ids go 12 to a key:
// companion_enrolment_id (the first, as a two-person ticket has always sent
// it, so older sessions still confirm) and companion_enrolment_ids_1, _2, ...
// for the rest, comma-separated. The webhook reads them back with paxIdsFrom.
const IDS_PER_KEY = 12;
export function paxMetadata(ids: string[]): Record<string, string> {
  if (!ids.length) return {};
  const out: Record<string, string> = { companion_enrolment_id: ids[0] };
  const rest = ids.slice(1);
  for (let i = 0; i * IDS_PER_KEY < rest.length; i++)
    out[`companion_enrolment_ids_${i + 1}`] = rest
      .slice(i * IDS_PER_KEY, (i + 1) * IDS_PER_KEY)
      .join(",");
  return out;
}
export function paxIdsFrom(metadata: Record<string, unknown>): string[] {
  const ids: string[] = [];
  const first = metadata.companion_enrolment_id;
  if (typeof first === "string" && first) ids.push(first.trim());
  for (let i = 1; ; i++) {
    const v = metadata[`companion_enrolment_ids_${i}`];
    if (typeof v !== "string") break;
    for (const id of v.split(",")) if (id.trim()) ids.push(id.trim());
  }
  return [...new Set(ids)];
}

export type EmbeddedMode = "embedded_page" | "embedded" | "elements";
// How the payment step opens. Default (28 Dec, Shawn: "is ok, can redirect
// to Stripe"): null, Stripe's own hosted page, which offers every payment
// method the account has turned on (Card, FPX, GrabPay). A cancelled payment
// comes back to the order form, a paid one to the thank-you page. Setting
// STRIPE_EMBEDDED_UI_MODE to embedded_page, embedded or elements draws the
// card form inside our page instead, without new code.
export const embeddedMode = (env: Env): EmbeddedMode | null => {
  const v = (env.STRIPE_EMBEDDED_UI_MODE ?? "").trim();
  return v === "embedded" || v === "embedded_page" || v === "elements"
    ? v
    : null;
};
// The publishable key (pk_test_ / pk_live_) is public by design; it is what
// lets the browser show Stripe's card form. Without it the page redirects.
export function publishableKey(env: Env): string | null {
  const k = (env.STRIPE_PUBLISHABLE_KEY ?? "").trim();
  return /^pk_(test|live)_[A-Za-z0-9]+$/.test(k) ? k : null;
}

export type CheckoutResult =
  // `url` is Stripe's page; null for an embedded session, which has a client
  // secret for the card form in our page instead.
  | { kind: "ok"; id: string; url: string | null; clientSecret?: string }
  // No secret: the route answers 503 rather than reserving a seat nobody can
  // pay for. Never a silent non-payment.
  | { kind: "not_configured" }
  // `detail` is Stripe's error type and code, or an error name. Never a body,
  // a key or a URL (§13: never log a secret).
  | { kind: "failed"; detail: string };

export type CheckoutPort = (input: CheckoutInput) => Promise<CheckoutResult>;

const SESSIONS_URL = "https://api.stripe.com/v1/checkout/sessions";

// Stripe accepts an expiry between 30 minutes and 24 hours ahead. The hold is
// 24 hours (`stripe_reservation_hours`, migration 006), so a normal
// reservation lands inside the window; a setting someone raises would not,
// and a clamped session beats a refused booking.
// Exported because §8.3's reservation rule has to agree with it: a hold with
// less than this left cannot carry a session, since the clamp would push the
// payment page past the seat.
export const MIN_EXPIRY_MS = 30 * 60 * 1000;
const MIN_MS = MIN_EXPIRY_MS;
const MAX_MS = 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 10_000;

export function secretKey(env: Env): string | null {
  return (env.STRIPE_SECRET_KEY ?? "").trim() || null;
}

// The site's own root, for the absolute addresses Stripe demands. Server
// configuration only: a request's Host, Origin or forwarded header could be
// spoofed, and a payer would be returned to someone else's site.
export function appBase(env: Env): string | null {
  const raw = (env.APP_BASE_URL ?? "").trim().replace(/\/+$/, "");
  if (!raw) return null;
  try {
    return new URL(raw).origin;
  } catch {
    return null;
  }
}

// The one answer to "can a payment complete here", read by the §8.3 route for
// its 503 and by the §10.1 cards for whether to offer registration at all. A
// card can therefore never invite a visitor into a path that ends in 503.
export function checkoutConfigured(env: Env): boolean {
  return secretKey(env) !== null && appBase(env) !== null;
}

// numeric(12,2) as a string to integer sen. String arithmetic, so 3200.05
// never becomes 320004.99999. Returns null for anything that is not an
// amount, which is a programming error rather than a visitor's input: the
// caller refuses the booking instead of charging a guess.
export function senFromMyr(amount: string): number | null {
  const m = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(amount.trim());
  if (!m) return null;
  const sen = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  return Number.isSafeInteger(sen) && sen > 0 ? sen : null;
}

function clampExpiry(expiresAt: Date, now = Date.now()): number {
  const want = expiresAt.getTime();
  const capped = Math.min(Math.max(want, now + MIN_MS), now + MAX_MS);
  if (capped !== want)
    console.warn(
      "checkout expiry clamped to Stripe's window",
      Math.round((want - now) / 60000),
      "min requested",
    );
  return Math.floor(capped / 1000);
}

export function sessionBody(
  input: CheckoutInput,
  sen: number,
): URLSearchParams {
  // A quantity is used only when the whole amount splits into whole sen per
  // person, which it does when it is the class price times the people.
  const q = input.quantity ?? 1;
  const qty = Number.isInteger(q) && q > 1 && sen % q === 0 ? q : 1;
  const body = new URLSearchParams({
    mode: "payment",
    expires_at: String(clampExpiry(input.expiresAt)),
    // Embedded: the visitor comes back to `return_url`; there is no cancel page.
    ...(input.embedded
      ? { ui_mode: input.embedded, return_url: input.successUrl }
      : { success_url: input.successUrl, cancel_url: input.cancelUrl }),
    // The webhook looks a payment up by what it carries (§11.2). These three
    // names are the contract with Shawn's webhook — renaming one here makes
    // every payment unmatchable, so they are asserted in the tests.
    "metadata[deal_id]": input.dealId,
    "metadata[enrolment_id]": input.enrolmentId,
    "metadata[class_id]": input.classId,
    client_reference_id: input.enrolmentId,
    "line_items[0][quantity]": String(qty),
    // MYR only (§4). The amount is the class's, read on the server.
    "line_items[0][price_data][currency]": "myr",
    "line_items[0][price_data][unit_amount]": String(sen / qty),
    "line_items[0][price_data][product_data][name]": input.productName,
  });
  if (input.promotionCodeId)
    body.set("discounts[0][promotion_code]", input.promotionCodeId);
  for (const [k, v] of Object.entries(
    paxMetadata(input.companionEnrolmentIds ?? []),
  ))
    body.set(`metadata[${k}]`, v);
  return body;
}

// One key per reservation, not per submission: a retry for the same seat must
// return the same payment page, and a client-chosen key must not be able to
// collide across two enrolments.
// A different coupon is a different request, so it gets its own key (Stripe
// refuses one key reused with other parameters).
export const idempotencyKey = (
  enrolmentId: string,
  promotionCodeId?: string,
) =>
  promotionCodeId
    ? `enrolment:${enrolmentId}:${promotionCodeId}`
    : `enrolment:${enrolmentId}`;

// §8.3's session call, named as the spec names it (v1.24, #13), because it is
// shared: `POST /api/public/register` injects it and `POST /api/deals/:id/
// checkout-link` (§7) will call the same function rather than write a second
// one. So it takes no form-shaped and no locale argument — both callers hand
// it the same CheckoutInput, and whoever builds the return addresses decides
// the locale before it gets here.
//
// `fetchImpl` is the seam the tests use; nothing else should pass it.
export function createCheckoutSession(
  env: Env,
  fetchImpl: typeof fetch = fetch,
): CheckoutPort {
  return async (input) => {
    const secret = secretKey(env);
    if (!secret) return { kind: "not_configured" };
    const sen = senFromMyr(input.amountMyr);
    if (sen === null) return { kind: "failed", detail: "bad_amount" };
    const post = async (body: URLSearchParams, key: string) => {
      const res = await fetchImpl(SESSIONS_URL, {
        method: "POST",
        headers: {
          authorization: `Bearer ${secret}`,
          "content-type": "application/x-www-form-urlencoded",
          // Stripe refuses one key reused with other parameters (a retry for
          // the same seat after the return address or price changed). A hash
          // of the body in the key keeps true retries idempotent and lets a
          // changed request through as its own.
          "idempotency-key": `${key}:${createHash("sha256").update(body.toString()).digest("hex").slice(0, 10)}`,
        },
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const json = (await res.json().catch(() => null)) as {
        id?: string;
        url?: string | null;
        client_secret?: string | null;
        error?: { type?: string; code?: string };
      } | null;
      return { res, json };
    };
    const failed = (r: Awaited<ReturnType<typeof post>>): CheckoutResult => ({
      kind: "failed",
      detail: `${r.json?.error?.type ?? r.res.status}/${r.json?.error?.code ?? "no_session"}`,
    });
    const baseKey = idempotencyKey(input.enrolmentId, input.promotionCodeId);
    try {
      if (input.embedded) {
        const r = await post(
          sessionBody(input, sen),
          `${baseKey}:${input.embedded}`,
        );
        if (r.res.ok && r.json?.id && r.json.client_secret)
          return {
            kind: "ok",
            id: r.json.id,
            url: null,
            clientSecret: r.json.client_secret,
          };
        // Stripe refused the embedded form (an API version that wants the other
        // ui_mode, say): log why and make the ordinary payment page instead.
        console.error(
          "embedded checkout refused; using the hosted page",
          failed(r),
        );
      }
      const hosted = { ...input, embedded: undefined };
      const r = await post(sessionBody(hosted, sen), baseKey);
      if (!r.res.ok || !r.json?.id || !r.json.url) return failed(r);
      return { kind: "ok", id: r.json.id, url: r.json.url };
    } catch (err) {
      // A timeout arrives here as TimeoutError. The reservation stands and
      // expires on its own; a retry reuses the idempotency key above.
      return { kind: "failed", detail: (err as Error).name || "fetch_failed" };
    }
  };
}
