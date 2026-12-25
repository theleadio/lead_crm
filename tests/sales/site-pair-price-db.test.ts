// The 2-pax price on an order block, end to end against the database: the
// order form endpoint (lib/sales/sites/checkout.ts), the CRM's register step
// (lib/public/register.ts) and the Stripe webhook. The price comes only from
// the PUBLISHED page, two seats are needed, Stripe is asked for the 2-pax
// price once, and the one payment is recorded once on the buyer with the
// second person covered by it. A 1-pax order is as it was. Stripe is faked.
import { after } from "node:test";
import assert from "node:assert/strict";
import { handleRegister } from "../../lib/public/handlers.ts";
import type {
  CheckoutInput,
  CheckoutResult,
} from "../../lib/payments/checkout.ts";
import { paymentStatusSql } from "../../lib/enrolments/payment-status.ts";
import {
  processStripeEvent,
  type StripeEvent,
} from "../../lib/sales/payments/stripe-webhook.ts";
import {
  createFunnel,
  getSite,
  updateSiteSettings,
} from "../../lib/sales/sites/admin.ts";
import { submitOrder, type OrderRaw } from "../../lib/sales/sites/checkout.ts";
import type {
  CrmRegisterInput,
  CrmRegisterResult,
} from "../../lib/sales/sites/crm-api.ts";
import { publishPage } from "../../lib/sales/sites/publish.ts";
import { closeDb, db } from "../../lib/sales/sql.ts";
import { it, newClass, newUser } from "./seed.ts";
import { orderPage, setDraftTree } from "./sites-fixtures.ts";

after(closeDb);

const ORDER_ID = "order-pair";
const KEY = "test-key-0123456789abcdef";
const ENV = {
  PUBLIC_API_KEY: KEY,
  RATE_LIMIT_SECRET: "rl-secret-0123456789abcdef",
  PUBLIC_ALLOWED_ORIGINS: "https://thelead.io",
  APP_BASE_URL: "https://lead.test",
  STRIPE_SECRET_KEY: "sk_test_x",
};

let n = 0;
const ip = () => `10.77.${(++n >> 8) & 255}.${n & 255}`;
const email = () => `${crypto.randomUUID()}@example.com`;
const phone = () => `012${Math.floor(1_000_000 + Math.random() * 8_999_999)}`;
const pal = () => ({ fullName: "Lim Wei", email: email(), phone: phone() });

const codeOf = async (classId: string) =>
  (await db()`SELECT code FROM class WHERE id = ${classId}`)[0].code as string;

// A funnel whose published checkout page sells `classCode` at its class price,
// or two people for `pair` (null: no 2-pax choice).
async function funnel(classCode: string, pair: string | null = "380.00") {
  const m = await newUser("marketing");
  const { siteId } = await createFunnel(m, {
    name: "JB",
    language: "zh",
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
  const order = {
    classCode,
    askCompany: false,
    ...(pair ? { pairPriceMyr: [pair] } : {}),
  };
  await setDraftTree(pay.id, orderPage(ORDER_ID, order));
  assert.equal((await publishPage(m, pay.id, pay.version)).kind, "ok");
  assert.equal((await publishPage(m, thanks.id, thanks.version)).kind, "ok");
  return { pay, order };
}

function fakeCheckout() {
  const calls: CheckoutInput[] = [];
  return {
    calls,
    port: async (i: CheckoutInput): Promise<CheckoutResult> => {
      calls.push(i);
      return {
        kind: "ok",
        id: `cs_pair_${calls.length}`,
        url: `https://pay.test/${calls.length}`,
      };
    },
  };
}

const register = (
  body: Record<string, unknown>,
  checkout = fakeCheckout().port,
) =>
  handleRegister(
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
        ...body,
      }),
    }),
    { env: ENV, captcha: async () => true, checkout },
  );

const seatsOf = async (classId: string) =>
  await db()`SELECT id, person_id, status, booker_person_id, price_paid_myr::text AS price FROM enrolment WHERE class_id = ${classId}`;

// ---- the order form endpoint ------------------------------------------------

const orderRaw = (pageId: string, over: Partial<OrderRaw> = {}): OrderRaw => ({
  pageId,
  formId: ORDER_ID,
  fullName: "Ann Lee",
  email: "ann@example.com",
  phone: "0123456789",
  consentMarketing: true,
  idempotencyKey: crypto.randomUUID(),
  landingUrl: "https://ai.thelead.io/x",
  referrer: null,
  ...over,
});
const fakeCrm = () => {
  const calls: CrmRegisterInput[] = [];
  const result: CrmRegisterResult = {
    kind: "checkout",
    url: "https://checkout.stripe.com/c/1",
  };
  return { calls, crm: async (i: CrmRegisterInput) => (calls.push(i), result) };
};

it("2 pax sends where the 2-pax price is, never an amount, with the second participant", async () => {
  const code = await codeOf(await newClass({ priceMyr: "240.00" }));
  const { pay } = await funnel(code);
  const { calls, crm } = fakeCrm();
  const p = pal();
  const r = await submitOrder(
    {
      ...orderRaw(pay.id, { pax: 2, companion: p }),
      amountMyr: "1.00",
    } as OrderRaw,
    { clientIp: null, crm },
  );
  assert.equal(r.kind, "redirect");
  assert.deepEqual(calls[0].pairTicket, { pageId: pay.id, formId: ORDER_ID });
  assert.deepEqual(calls[0].companion, p);
  assert.equal(calls[0].classCode, code);
  assert.ok(
    !JSON.stringify(calls[0]).includes("1.00"),
    "no amount from the visitor travels on",
  );
});

it("2 pax needs the second participant, and a page with no 2-pax price refuses 2 pax", async () => {
  const code = await codeOf(await newClass({ priceMyr: "240.00" }));
  const { pay } = await funnel(code);
  const { calls, crm } = fakeCrm();
  assert.equal(
    (await submitOrder(orderRaw(pay.id, { pax: 2 }), { clientIp: null, crm }))
      .kind,
    "invalid",
  );
  const plain = await funnel(code, null);
  assert.deepEqual(
    await submitOrder(orderRaw(plain.pay.id, { pax: 2, companion: pal() }), {
      clientIp: null,
      crm,
    }),
    {
      kind: "invalid",
      fields: { pax: "invalid" },
    },
  );
  assert.equal(calls.length, 0);
});

it("1 pax on a page that offers 2 pax is a plain one-person order", async () => {
  const code = await codeOf(await newClass({ priceMyr: "240.00" }));
  const { pay } = await funnel(code);
  const { calls, crm } = fakeCrm();
  assert.equal(
    (
      await submitOrder(orderRaw(pay.id, { companion: pal() }), {
        clientIp: null,
        crm,
      })
    ).kind,
    "redirect",
  );
  assert.equal(calls[0].pairTicket, undefined);
  assert.equal(calls[0].companion, undefined);
});

// ---- the CRM's register step ------------------------------------------------

it("a 2-pax registration charges the published 2-pax price once and holds two seats", async () => {
  const classId = await newClass({ priceMyr: "240.00", capacity: 5 });
  const { pay } = await funnel(await codeOf(classId));
  const stripe = fakeCheckout();
  const res = await register(
    {
      classCode: await codeOf(classId),
      companion: pal(),
      pairTicket: { pageId: pay.id, formId: ORDER_ID },
    },
    stripe.port,
  );
  assert.equal(res.status, 201, await res.clone().text());
  const { personId } = (await res.json()) as { personId: string };
  assert.equal(stripe.calls.length, 1);
  assert.equal(stripe.calls[0].amountMyr, "380.00");
  const rows = await seatsOf(classId);
  assert.equal(rows.length, 2);
  const buyer = rows.find((r) => r.person_id === personId)!;
  const second = rows.find((r) => r.person_id !== personId)!;
  assert.equal(buyer.price, "380.00");
  assert.equal(second.price, "0.00");
  assert.equal(second.booker_person_id, personId);
  assert.equal(stripe.calls[0].companionEnrolmentIds?.[0], second.id);
});

it("the 2-pax price comes only from the published page", async () => {
  const classId = await newClass({ priceMyr: "240.00", capacity: 5 });
  const code = await codeOf(classId);
  const { pay, order } = await funnel(code);
  // An unpublished draft and amounts in the body change nothing.
  await setDraftTree(
    pay.id,
    orderPage(ORDER_ID, { ...order, pairPriceMyr: ["1.00"] }),
  );
  const stripe = fakeCheckout();
  const res = await register(
    {
      classCode: code,
      companion: pal(),
      pairTicket: { pageId: pay.id, formId: ORDER_ID },
      amountMyr: "1.00",
      pairPriceMyr: "1.00",
      priceMyr: "1.00",
    },
    stripe.port,
  );
  assert.equal(res.status, 201, await res.clone().text());
  assert.equal(stripe.calls[0].amountMyr, "380.00");

  // A page that offers no 2-pax price, or a form id that is not on it: refused, nothing held.
  const plain = await funnel(code, null);
  for (const pairTicket of [
    { pageId: plain.pay.id, formId: ORDER_ID },
    { pageId: pay.id, formId: "nope" },
    { pageId: crypto.randomUUID(), formId: ORDER_ID },
  ]) {
    const before = (await seatsOf(classId)).length;
    const r = await register(
      { classCode: code, companion: pal(), pairTicket },
      stripe.port,
    );
    assert.equal(r.status, 409, await r.clone().text());
    assert.equal(
      ((await r.json()) as { error: { code: string } }).error.code,
      "class_unavailable",
    );
    assert.equal((await seatsOf(classId)).length, before);
  }
  // 2 pax with no second participant: refused too.
  const lone = await register(
    { classCode: code, pairTicket: { pageId: pay.id, formId: ORDER_ID } },
    stripe.port,
  );
  assert.equal(lone.status, 409);
  assert.equal(stripe.calls.length, 1);
});

it("2 pax is refused when only one seat is left", async () => {
  const classId = await newClass({ priceMyr: "240.00", capacity: 1 });
  const { pay } = await funnel(await codeOf(classId));
  const stripe = fakeCheckout();
  const res = await register(
    {
      classCode: await codeOf(classId),
      companion: pal(),
      pairTicket: { pageId: pay.id, formId: ORDER_ID },
    },
    stripe.port,
  );
  assert.equal(res.status, 409);
  assert.equal(
    ((await res.json()) as { error: { code: string } }).error.code,
    "no_seats",
  );
  assert.equal((await seatsOf(classId)).length, 0);
  assert.equal(stripe.calls.length, 0);
});

it("a 1-pax registration is unchanged: class price, one seat", async () => {
  const classId = await newClass({ priceMyr: "240.00", capacity: 1 });
  await funnel(await codeOf(classId));
  const stripe = fakeCheckout();
  const res = await register({ classCode: await codeOf(classId) }, stripe.port);
  assert.equal(res.status, 201, await res.clone().text());
  assert.equal(stripe.calls[0].amountMyr, "240.00");
  assert.equal(stripe.calls[0].companionEnrolmentIds, undefined);
  const rows = await seatsOf(classId);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].price, "240.00");
});

// ---- the payment ------------------------------------------------------------

it("the 2-pax payment is recorded once at RM380, and the second person is covered by it", async () => {
  await newUser("super_admin");
  const classId = await newClass({ priceMyr: "240.00", capacity: 5 });
  const { pay } = await funnel(await codeOf(classId));
  const stripe = fakeCheckout();
  const res = await register(
    {
      classCode: await codeOf(classId),
      companion: pal(),
      pairTicket: { pageId: pay.id, formId: ORDER_ID },
    },
    stripe.port,
  );
  assert.equal(res.status, 201);
  const c = stripe.calls[0];
  const event: StripeEvent = {
    id: `evt_pair_${crypto.randomUUID()}`,
    type: "checkout.session.completed",
    created: Math.floor(Date.now() / 1000),
    data: {
      object: {
        id: `cs_pair_${crypto.randomUUID()}`,
        object: "checkout.session",
        payment_status: "paid",
        payment_intent: `pi_${crypto.randomUUID()}`,
        amount_total: 38000, // what Stripe was asked for: RM380
        currency: "myr",
        client_reference_id: c.enrolmentId,
        metadata: {
          enrolment_id: c.enrolmentId,
          class_id: c.classId,
          deal_id: c.dealId,
          companion_enrolment_id: c.companionEnrolmentIds?.[0],
        },
        customer_details: {
          name: "Tan Mei Ling",
          email: "meiling@example.com",
        },
      },
    },
  };
  const fetchImpl = (async () =>
    new Response(
      JSON.stringify({ data: [{ payment_method_details: { type: "card" } }] }),
      { status: 200 },
    )) as unknown as typeof fetch;
  assert.equal(
    (await processStripeEvent(event, { secretKey: "sk_test_fake", fetchImpl }))
      .kind,
    "recorded",
  );
  // A replay records nothing more.
  await processStripeEvent(event, { secretKey: "sk_test_fake", fetchImpl });

  const payments = await db()`
    SELECT p.enrolment_id, p.amount_myr::text AS amount FROM payment p
    JOIN enrolment e ON e.id = p.enrolment_id WHERE e.class_id = ${classId}`;
  assert.deepEqual(
    payments.map((p) => [p.enrolment_id, p.amount]),
    [[c.enrolmentId, "380.00"]],
  );
  const sql = db();
  const status = await sql`
    SELECT e.id, e.status, ${paymentStatusSql(sql)} AS pay FROM enrolment e WHERE e.class_id = ${classId}`;
  const byId = Object.fromEntries(status.map((r) => [r.id as string, r]));
  assert.equal(byId[c.enrolmentId].status, "confirmed");
  assert.equal(byId[c.enrolmentId].pay, "paid");
  assert.equal(byId[c.companionEnrolmentIds![0]].status, "confirmed");
  assert.equal(byId[c.companionEnrolmentIds![0]].pay, "covered");
  // Revenue: RM380 once, whether read from payments or from the seats' prices.
  const [{ seats }] =
    await db()`SELECT sum(price_paid_myr)::text AS seats FROM enrolment WHERE class_id = ${classId}`;
  assert.equal(seats, "380.00");
});
