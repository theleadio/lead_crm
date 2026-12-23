import { secretKey } from "./checkout.ts";
import type { Env } from "../public/guard.ts";

// Coupons: promotion codes made in the Stripe dashboard (Products > Coupons).
// The page's "Apply" box asks here whether a code is good and what it takes
// off; the checkout then passes the promotion code's id to Stripe, which
// applies it and enforces its own limits (expiry, redemptions, minimum amount).
//
// Stripe calls, from the API reference (read 4 Dec 2026):
//  - GET /v1/promotion_codes?code=&active=true&limit=1 (code is case-insensitive);
//    the coupon id is `promotion.coupon` on the promotion code.
//  - GET /v1/coupons/{id}: percent_off, amount_off (+ currency), valid.
//  - Checkout Session create: discounts[0][promotion_code].
// Not testable here without a Stripe key: check the first real code in test mode.

export type Promo = {
  id: string; // promotion code id (promo_...)
  percentOff: number | null;
  amountOffSen: number | null;
};

const CODE = /^[A-Za-z0-9-]{1,40}$/;
const API = "https://api.stripe.com/v1";

type PromoCodeJson = {
  id?: string;
  promotion?: { coupon?: unknown };
  coupon?: unknown; // older API versions
};
type CouponJson = {
  valid?: boolean;
  percent_off?: number | null;
  amount_off?: number | null;
  currency?: string | null;
};

const couponId = (pc: PromoCodeJson): string | null => {
  const c = pc.promotion?.coupon ?? pc.coupon;
  if (typeof c === "string") return c;
  if (
    c &&
    typeof c === "object" &&
    typeof (c as { id?: unknown }).id === "string"
  )
    return (c as { id: string }).id;
  return null;
};

// null: no such active code (or not valid). "error": Stripe could not be asked.
export async function findPromotion(
  env: Env,
  code: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Promo | null | "error"> {
  const secret = secretKey(env);
  if (!secret) return "error";
  const c = code.trim();
  if (!CODE.test(c)) return null;
  const get = async (path: string) => {
    const res = await fetchImpl(`${API}${path}`, {
      headers: { authorization: `Bearer ${secret}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`stripe ${res.status}`);
    return (await res.json()) as unknown;
  };
  try {
    const list = (await get(
      `/promotion_codes?code=${encodeURIComponent(c)}&active=true&limit=1`,
    )) as { data?: PromoCodeJson[] } | null;
    const pc = list?.data?.[0];
    if (!pc?.id) return null;
    const cid = couponId(pc);
    if (!cid) return null;
    const cp = (await get(
      `/coupons/${encodeURIComponent(cid)}`,
    )) as CouponJson | null;
    if (!cp || cp.valid !== true) return null;
    const percent =
      typeof cp.percent_off === "number" &&
      cp.percent_off > 0 &&
      cp.percent_off <= 100
        ? cp.percent_off
        : null;
    const amount =
      typeof cp.amount_off === "number" &&
      cp.amount_off > 0 &&
      (cp.currency ?? "").toLowerCase() === "myr"
        ? cp.amount_off
        : null;
    if (percent === null && amount === null) return null; // not a discount we can show or apply in MYR
    return { id: pc.id, percentOff: percent, amountOffSen: amount };
  } catch (err) {
    console.error("promotion lookup failed", (err as Error).name);
    return "error";
  }
}

// What the code takes off a price in sen, for the page's preview (Stripe
// computes the real figure at checkout).
export function discountSen(
  totalSen: number,
  p: Pick<Promo, "percentOff" | "amountOffSen">,
): number {
  const off =
    p.percentOff !== null
      ? Math.round((totalSen * p.percentOff) / 100)
      : (p.amountOffSen ?? 0);
  return Math.max(0, Math.min(totalSen, off));
}
