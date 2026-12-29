// Shawn, 29 Dec: certification programmes sell up to 3 pax (RM100 off each for
// 2, RM200 off each for 3), Mastery classes up to 7 at the class price, and a
// coupon never stacks on the group discount. End to end through the register
// step against the database; Stripe is faked.
import { after } from "node:test";
import assert from "node:assert/strict";
import { handleRegister } from "../../lib/public/handlers.ts";
import type {
  CheckoutInput,
  CheckoutResult,
} from "../../lib/payments/checkout.ts";
import {
  createFunnel,
  getSite,
  updateSiteSettings,
} from "../../lib/sales/sites/admin.ts";
import { paxRule, paxOffSen } from "../../lib/sales/sites/pax-rules.ts";
import { publishPage } from "../../lib/sales/sites/publish.ts";
import { closeDb, db } from "../../lib/sales/sql.ts";
import { it, newClass, newUser } from "./seed.ts";
import { orderPage, setDraftTree } from "./sites-fixtures.ts";

after(closeDb);

const ORDER_ID = "order-rules";
const KEY = "test-key-0123456789abcdef";
const ENV = {
  PUBLIC_API_KEY: KEY,
  RATE_LIMIT_SECRET: "rl-secret-0123456789abcdef",
  PUBLIC_ALLOWED_ORIGINS: "https://thelead.io",
  APP_BASE_URL: "https://lead.test",
  STRIPE_SECRET_KEY: "sk_test_x",
};

let n = 0;
const ip = () => `10.78.${(++n >> 8) & 255}.${n & 255}`;
const email = () => `${crypto.randomUUID()}@example.com`;
const phone = () => `012${Math.floor(1_000_000 + Math.random() * 8_999_999)}`;
const pals = (k: number) =>
  Array.from({ length: k }, () => ({
    fullName: "Lim Wei",
    email: email(),
    phone: phone(),
  }));

// A class of a course with this track and name, sold by a published many-people page.
async function sold(track: string, name: string, price: string) {
  const [course] = await db()`
    INSERT INTO course (code, name_en, track, duration_days, list_price_myr)
    VALUES (${`T-${crypto.randomUUID()}`}, ${name}, ${track}, 1, 1500)
    RETURNING id`;
  const classId = await newClass({
    courseId: course.id as string,
    priceMyr: price,
    capacity: 30,
  });
  const [{ code }] = await db()`SELECT code FROM class WHERE id = ${classId}`;
  const m = await newUser("marketing");
  const { siteId } = await createFunnel(m, {
    name: "R",
    language: "en",
    basePath: `/t-${crypto.randomUUID().slice(0, 8)}`,
  });
  let s = (await getSite(m, siteId))!;
  await updateSiteSettings(
    m,
    siteId,
    {
      pixels: {},
      capi: false,
      paymentMode: "test",
      seo: {},
      privacyUrl: "https://example.com/privacy",
    },
    s.version,
  );
  s = (await getSite(m, siteId))!;
  const [, pay, thanks] = s.steps;
  await setDraftTree(
    pay.id,
    orderPage(ORDER_ID, {
      classCode: code as string,
      askCompany: false,
      manyPax: true,
      coupon: true,
    }),
  );
  assert.equal((await publishPage(m, pay.id, pay.version)).kind, "ok");
  assert.equal((await publishPage(m, thanks.id, thanks.version)).kind, "ok");
  return { code: code as string, classId, pageId: pay.id };
}

async function order(
  c: { code: string; pageId: string },
  pax: number,
  couponCode?: string,
) {
  const calls: CheckoutInput[] = [];
  const res = await handleRegister(
    new Request("https://crm.test/api/public/register", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": KEY,
        "x-real-ip": ip(),
      },
      body: JSON.stringify({
        idempotencyKey: crypto.randomUUID(),
        fullName: "Tan Mei Ling",
        email: email(),
        phone: phone(),
        hrdcIntended: false,
        classCode: c.code,
        couponCode,
        ...(pax > 1
          ? {
              companions: pals(pax - 1),
              pax,
              pairTicket: { pageId: c.pageId, formId: ORDER_ID },
            }
          : {}),
      }),
    }),
    {
      env: ENV,
      captcha: async () => true,
      checkout: async (i: CheckoutInput): Promise<CheckoutResult> => {
        calls.push(i);
        return {
          kind: "ok",
          id: `cs_r_${crypto.randomUUID()}`,
          url: "https://pay.test/1",
        };
      },
    },
  );
  return { status: res.status, call: calls[0] };
}

// Stripe's two coupon reads, faked: `amount` sen off.
async function withCoupon<T>(amount: number, run: () => Promise<T>) {
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: unknown) =>
    Response.json(
      String(url).includes("promotion_codes")
        ? { data: [{ id: "promo_1", promotion: { coupon: "c1" } }] }
        : { valid: true, amount_off: amount, currency: "myr" },
    )) as typeof fetch;
  try {
    return await run();
  } finally {
    globalThis.fetch = real;
  }
}

it("certification: 2 pax is RM100 off each, 3 pax RM200 off each, 4 is refused", async () => {
  const c = await sold(
    "certification",
    "AI Full-Stack Building Certification",
    "3480.00",
  );
  for (const [pax, total] of [
    [1, "3480.00"],
    [2, "6760.00"],
    [3, "9840.00"],
  ] as const) {
    const r = await order(c, pax);
    assert.equal(r.status, 201);
    assert.equal(r.call.amountMyr, total, `${pax} pax`);
    assert.equal(r.call.quantity, pax > 1 ? pax : undefined);
  }
  const four = await order(c, 4);
  assert.equal(four.status, 409);
  assert.equal(four.call, undefined);
});

it("the Foundation course counts as certification whatever its track", async () => {
  const c = await sold("workshop", "AI Agents Foundation", "2980.00");
  assert.equal((await order(c, 3)).call.amountMyr, "8340.00");
});

it("Mastery: 7 pax at the class price, 8 refused, whatever its track", async () => {
  const c = await sold(
    "workshop",
    "Gemini & Google Antigravity Mastery",
    "780.00",
  );
  assert.equal((await order(c, 7)).call.amountMyr, "5460.00");
  assert.equal((await order(c, 8)).status, 409);
});

it("a smaller coupon is not used on top of the group discount", async () => {
  const c = await sold(
    "certification",
    "Professional AI Engineering Certification",
    "3480.00",
  );
  const r = await withCoupon(10_000, () => order(c, 3, "SAVE100"));
  assert.equal(r.call.amountMyr, "9840.00");
  assert.equal(r.call.promotionCodeId, undefined);
});

it("a bigger coupon replaces the group discount", async () => {
  const c = await sold(
    "certification",
    "Professional AI Engineering Certification",
    "3480.00",
  );
  const r = await withCoupon(100_000, () => order(c, 3, "SAVE1000"));
  assert.equal(r.call.amountMyr, "10440.00");
  assert.equal(r.call.promotionCodeId, "promo_1");
});

it("a coupon on 1 pax is unchanged", async () => {
  const c = await sold(
    "certification",
    "Professional AI Engineering Certification",
    "3480.00",
  );
  const r = await withCoupon(10_000, () => order(c, 1, "SAVE100"));
  assert.equal(r.call.amountMyr, "3480.00");
  assert.equal(r.call.promotionCodeId, "promo_1");
});

it("the rules are only for these two kinds of course, and never free a seat", async () => {
  assert.equal(
    paxRule({ track: "workshop", nameEn: "AI Agents Workshop" }),
    null,
  );
  const cert = paxRule({ track: "certification", nameEn: "X" });
  assert.equal(paxOffSen(cert, 3, 348_000), 60_000);
  assert.equal(paxOffSen(cert, 3, 1_000), 0);
});
