// Coupons (Stripe promotion codes): the lookup, the checkout body, the
// idempotency key, the schema and the site client's mapping. No network:
// every Stripe call goes to a fake fetch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { findPromotion, discountSen } from "../lib/payments/promo.ts";
import { idempotencyKey, sessionBody, type CheckoutInput } from "../lib/payments/checkout.ts";
import { registerSchema } from "../lib/validation/public.ts";
import { buildPayload, parseSettings } from "../lib/sales/sites/runtime-core.ts";

const env = { STRIPE_SECRET_KEY: "sk_test_x" };
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });

function fake(routes: Record<string, () => Response>) {
  const urls: string[] = [];
  const f = (async (url: string | URL | Request) => {
    const u = String(url);
    urls.push(u);
    const k = Object.keys(routes).find((r) => u.includes(r));
    return k ? routes[k]() : json({}, 500);
  }) as unknown as typeof fetch;
  return { f, urls };
}

test("a percent code is found through its coupon", async () => {
  const { f, urls } = fake({
    "/promotion_codes": () => json({ data: [{ id: "promo_1", promotion: { coupon: "cpn_1" } }] }),
    "/coupons/cpn_1": () => json({ valid: true, percent_off: 10 }),
  });
  assert.deepEqual(await findPromotion(env, "EARLY10", f), { id: "promo_1", percentOff: 10, amountOffSen: null });
  assert.ok(urls[0].includes("code=EARLY10") && urls[0].includes("active=true"));
});

test("an MYR amount code works, another currency is refused", async () => {
  const mk = (currency: string) =>
    fake({
      "/promotion_codes": () => json({ data: [{ id: "promo_2", coupon: "cpn_2" }] }),
      "/coupons/": () => json({ valid: true, amount_off: 5000, currency }),
    }).f;
  assert.deepEqual(await findPromotion(env, "RM50", mk("myr")), { id: "promo_2", percentOff: null, amountOffSen: 5000 });
  assert.equal(await findPromotion(env, "USD50", mk("usd")), null);
});

test("unknown, expired, malformed codes are null; Stripe trouble is error", async () => {
  assert.equal(await findPromotion(env, "NOPE", fake({ "/promotion_codes": () => json({ data: [] }) }).f), null);
  const expired = fake({
    "/promotion_codes": () => json({ data: [{ id: "p", promotion: { coupon: "c" } }] }),
    "/coupons/": () => json({ valid: false, percent_off: 10 }),
  }).f;
  assert.equal(await findPromotion(env, "OLD", expired), null);
  assert.equal(await findPromotion(env, "bad code!", fake({}).f), null);
  assert.equal(await findPromotion(env, "X", fake({ "/promotion_codes": () => json({}, 500) }).f), "error");
  assert.equal(await findPromotion({}, "X", fake({}).f), "error");
});

test("discountSen never goes below zero or above the total", () => {
  assert.equal(discountSen(10000, { percentOff: 10, amountOffSen: null }), 1000);
  assert.equal(discountSen(10000, { percentOff: null, amountOffSen: 99999 }), 10000);
});

const input: CheckoutInput = {
  dealId: "d", enrolmentId: "e-1", classId: "c", amountMyr: "3200.00", productName: "P",
  expiresAt: new Date(Date.now() + 23 * 3600_000), successUrl: "https://x.test/s", cancelUrl: "https://x.test/c",
};

test("checkout passes the promotion code id and keys the request by it", () => {
  const b = sessionBody({ ...input, promotionCodeId: "promo_1" }, 320000);
  assert.equal(b.get("discounts[0][promotion_code]"), "promo_1");
  assert.equal(sessionBody(input, 320000).get("discounts[0][promotion_code]"), null);
  assert.equal(idempotencyKey("e-1"), "enrolment:e-1");
  assert.equal(idempotencyKey("e-1", "promo_1"), "enrolment:e-1:promo_1");
});

test("register accepts a couponCode and caps it", () => {
  const base = { fullName: "A", email: "a@b.my", classCode: "X" };
  const ok = registerSchema.safeParse({ ...base, couponCode: "EARLY10" });
  assert.ok(ok.success && ok.data.couponCode === "EARLY10");
  assert.equal(registerSchema.safeParse({ ...base, couponCode: "x".repeat(41) }).success, false);
});

test("the page sends a coupon only when the block has the box", () => {
  const order = (coupon: boolean) =>
    parseSettings(JSON.stringify({ classCode: "A", askCompany: false, ...(coupon ? { coupon: true } : {}) }), "order")!;
  const ids = { pageId: "p", formId: "f", idempotencyKey: "k", landingUrl: "", referrer: "" };
  const v = { fullName: "A", email: "a@b.my", phone: "1" };
  assert.equal(buildPayload(order(true), ids, v, false, undefined, { couponCode: "EARLY10" }).couponCode, "EARLY10");
  assert.equal(buildPayload(order(false), ids, v, false, undefined, { couponCode: "EARLY10" }).couponCode, undefined);
});
