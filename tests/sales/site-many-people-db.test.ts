// Several people on one order (Shawn, 25 Dec: "full price each", "only by
// seats left"), end to end against the database: the order form endpoint
// (lib/sales/sites/checkout.ts), the CRM's register step
// (lib/public/register.ts) and the Stripe webhook. Each person pays the class
// price, gets their own seat and gives their own details; the seats left are
// the only limit; the one payment confirms every seat. A 2-pax price still
// wins for 2 people. Stripe is faked.
import { after } from "node:test";
import assert from "node:assert/strict";
import { handleRegister } from "../../lib/public/handlers.ts";
import { seatsLeftFor } from "../../lib/public/schedule.ts";
import {
  paxMetadata,
  type CheckoutInput,
  type CheckoutResult,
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

const ORDER_ID = "order-many";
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

// A funnel whose published checkout page sells `classCode` to any number of
// people (manyPax), with an optional 2-pax price.
async function funnel(
  classCode: string,
  opts: { many?: boolean; pair?: string } = {},
) {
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
    ...(opts.many === false ? {} : { manyPax: true }),
    ...(opts.pair ? { pairPriceMyr: [opts.pair] } : {}),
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
        id: `cs_many_${calls.length}`,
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

const orderRaw = (pageId: string, over: Partial<OrderRaw> = {}): OrderRaw => ({
  pageId,
  formId: ORDER_ID,
  fullName: "Ann Lee",
  email: "ann@example.com",
  phone: "0123000111",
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
const pals = (k: number) => Array.from({ length: k }, pal);

// ---- the order form endpoint ------------------------------------------------

it("3 people send everyone's details and the head count, never an amount", async () => {
  const code = await codeOf(await newClass({ priceMyr: "780.00" }));
  const { pay } = await funnel(code);
  const { calls, crm } = fakeCrm();
  const people = pals(2);
  const r = await submitOrder(
    orderRaw(pay.id, { pax: 3, companions: people }),
    {
      clientIp: null,
      crm,
    },
  );
  assert.equal(r.kind, "redirect");
  assert.equal(calls[0].pax, 3);
  assert.deepEqual(calls[0].companions, people);
  assert.deepEqual(calls[0].pairTicket, { pageId: pay.id, formId: ORDER_ID });
  assert.match(String(calls[0].message), /Participant 3: Lim Wei/);
});

it("2 people on a many-people page with no 2-pax price send one companion", async () => {
  const code = await codeOf(await newClass({ priceMyr: "780.00" }));
  const { pay } = await funnel(code);
  const { calls, crm } = fakeCrm();
  const [p] = pals(1);
  const r = await submitOrder(orderRaw(pay.id, { pax: 2, companions: [p] }), {
    clientIp: null,
    crm,
  });
  assert.equal(r.kind, "redirect");
  assert.deepEqual(calls[0].companion, p);
  assert.equal(calls[0].companions, undefined);
});

it("every extra person needs their own details, unlike the buyer's and each other's", async () => {
  const code = await codeOf(await newClass({ priceMyr: "780.00" }));
  const { pay } = await funnel(code);
  const { calls, crm } = fakeCrm();
  const a = pal();
  const r = await submitOrder(
    orderRaw(pay.id, {
      pax: 4,
      companions: [
        a,
        { ...pal(), email: a.email },
        { fullName: "", email: "x", phone: "1" },
      ],
    }),
    { clientIp: null, crm },
  );
  assert.deepEqual(r, {
    kind: "invalid",
    fields: {
      companionEmail_3: "same_as_other",
      companionFullName_4: "required",
      companionEmail_4: "invalid",
      companionPhone_4: "invalid",
    },
  });
  const mine = await submitOrder(
    orderRaw(pay.id, {
      pax: 2,
      companions: [{ ...pal(), email: "ANN@example.com" }],
    }),
    { clientIp: null, crm },
  );
  assert.deepEqual(mine, {
    kind: "invalid",
    fields: { companionEmail: "same_as_buyer" },
  });
  assert.equal(calls.length, 0);
});

it("a page that does not offer several people refuses more than 1 (or 2 at a 2-pax price)", async () => {
  const code = await codeOf(await newClass({ priceMyr: "240.00" }));
  const { calls, crm } = fakeCrm();
  const plain = await funnel(code, { many: false, pair: "380.00" });
  assert.deepEqual(
    await submitOrder(orderRaw(plain.pay.id, { pax: 3, companions: pals(2) }), {
      clientIp: null,
      crm,
    }),
    { kind: "invalid", fields: { pax: "invalid" } },
  );
  assert.equal(
    (
      await submitOrder(orderRaw(plain.pay.id, { pax: 2, companion: pal() }), {
        clientIp: null,
        crm,
      })
    ).kind,
    "redirect",
  );
  assert.equal(calls.length, 1);
});

// ---- the CRM's register step ------------------------------------------------

it("3 people are charged the class price 3 times and hold 3 seats", async () => {
  const classId = await newClass({ priceMyr: "780.00", capacity: 5 });
  const { pay } = await funnel(await codeOf(classId));
  const stripe = fakeCheckout();
  const res = await register(
    {
      classCode: await codeOf(classId),
      companions: pals(2),
      pax: 3,
      pairTicket: { pageId: pay.id, formId: ORDER_ID },
    },
    stripe.port,
  );
  assert.equal(res.status, 201, await res.clone().text());
  const { personId } = (await res.json()) as { personId: string };
  assert.equal(stripe.calls[0].amountMyr, "2340.00");
  assert.equal(stripe.calls[0].quantity, 3);
  const rows = await seatsOf(classId);
  assert.equal(rows.length, 3);
  const buyer = rows.find((r) => r.person_id === personId)!;
  assert.equal(buyer.price, "2340.00");
  const others = rows.filter((r) => r.person_id !== personId);
  assert.ok(
    others.every((r) => r.price === "0.00" && r.booker_person_id === personId),
  );
  assert.deepEqual(
    [...stripe.calls[0].companionEnrolmentIds!].sort(),
    others.map((r) => r.id as string).sort(),
  );
});

it("a 2-pax price still wins for 2 people on a many-people page", async () => {
  const classId = await newClass({ priceMyr: "240.00", capacity: 5 });
  const { pay } = await funnel(await codeOf(classId), { pair: "380.00" });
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
  assert.equal(stripe.calls[0].amountMyr, "380.00");
  assert.equal(stripe.calls[0].quantity, undefined);
});

it("more people than the seats left holds nothing and charges nothing", async () => {
  const classId = await newClass({ priceMyr: "780.00", capacity: 3 });
  const code = await codeOf(classId);
  const { pay } = await funnel(code);
  // One seat already taken: 2 left.
  const stripe = fakeCheckout();
  assert.equal((await register({ classCode: code }, stripe.port)).status, 201);
  const res = await register(
    {
      classCode: code,
      companions: pals(2),
      pax: 3,
      pairTicket: { pageId: pay.id, formId: ORDER_ID },
    },
    stripe.port,
  );
  assert.equal(res.status, 409);
  assert.equal(stripe.calls.length, 1);
  assert.equal((await seatsOf(classId)).length, 1);
  // Exactly the seats left is fine.
  const ok = await register(
    {
      classCode: code,
      companion: pal(),
      pax: 2,
      pairTicket: { pageId: pay.id, formId: ORDER_ID },
    },
    stripe.port,
  );
  assert.equal(ok.status, 201, await ok.clone().text());
  assert.equal((await seatsOf(classId)).length, 3);
});

it("someone already in the class rolls the whole order back", async () => {
  const classId = await newClass({ priceMyr: "780.00", capacity: 10 });
  const code = await codeOf(classId);
  const { pay } = await funnel(code);
  const stripe = fakeCheckout();
  const taken = pal();
  assert.equal(
    (
      await register(
        {
          classCode: code,
          fullName: taken.fullName,
          email: taken.email,
          phone: taken.phone,
        },
        stripe.port,
      )
    ).status,
    201,
  );
  await db()`UPDATE enrolment SET status = 'confirmed' WHERE class_id = ${classId}`;
  const res = await register(
    {
      classCode: code,
      companions: [pal(), taken],
      pax: 3,
      pairTicket: { pageId: pay.id, formId: ORDER_ID },
    },
    stripe.port,
  );
  assert.equal(res.status, 409);
  assert.equal(
    (await seatsOf(classId)).length,
    1,
    "no seat of the refused order stays held",
  );
});

it("a head count that does not match the people sent, or several people without the page, is refused", async () => {
  const classId = await newClass({ priceMyr: "780.00", capacity: 10 });
  const code = await codeOf(classId);
  const { pay } = await funnel(code);
  const stripe = fakeCheckout();
  const wrong = await register(
    {
      classCode: code,
      companions: pals(2),
      pax: 4,
      pairTicket: { pageId: pay.id, formId: ORDER_ID },
    },
    stripe.port,
  );
  assert.equal(wrong.status, 409);
  const noPage = await register(
    { classCode: code, companions: pals(2), pax: 3 },
    stripe.port,
  );
  assert.equal(noPage.status, 409);
  const off = await funnel(code, { many: false });
  const notOffered = await register(
    {
      classCode: code,
      companions: pals(2),
      pax: 3,
      pairTicket: { pageId: off.pay.id, formId: ORDER_ID },
    },
    stripe.port,
  );
  assert.equal(notOffered.status, 409);
  assert.equal(stripe.calls.length, 0);
  assert.equal((await seatsOf(classId)).length, 0);
});

// ---- the payment ------------------------------------------------------------

it("the one payment for 4 people is recorded once and confirms all 4 seats", async () => {
  await newUser("super_admin");
  const classId = await newClass({ priceMyr: "780.00", capacity: 30 });
  const { pay } = await funnel(await codeOf(classId));
  const stripe = fakeCheckout();
  const res = await register(
    {
      classCode: await codeOf(classId),
      companions: pals(3),
      pax: 4,
      pairTicket: { pageId: pay.id, formId: ORDER_ID },
    },
    stripe.port,
  );
  assert.equal(res.status, 201);
  const c = stripe.calls[0];
  const metadata: Record<string, string> = {
    enrolment_id: c.enrolmentId,
    class_id: c.classId,
    deal_id: c.dealId,
    ...paxMetadata(c.companionEnrolmentIds ?? []),
  };
  const event: StripeEvent = {
    id: `evt_many_${crypto.randomUUID()}`,
    type: "checkout.session.completed",
    created: Math.floor(Date.now() / 1000),
    data: {
      object: {
        id: `cs_many_${crypto.randomUUID()}`,
        object: "checkout.session",
        payment_status: "paid",
        payment_intent: `pi_${crypto.randomUUID()}`,
        amount_total: 312000,
        currency: "myr",
        client_reference_id: c.enrolmentId,
        metadata,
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
  await processStripeEvent(event, { secretKey: "sk_test_fake", fetchImpl });
  const payments = await db()`
    SELECT p.enrolment_id, p.amount_myr::text AS amount FROM payment p
    JOIN enrolment e ON e.id = p.enrolment_id WHERE e.class_id = ${classId}`;
  assert.deepEqual(
    payments.map((p) => [p.enrolment_id, p.amount]),
    [[c.enrolmentId, "3120.00"]],
  );
  const sql = db();
  const status = await sql`
    SELECT e.id, e.status, ${paymentStatusSql(sql)} AS pay FROM enrolment e WHERE e.class_id = ${classId}`;
  assert.equal(status.length, 4);
  for (const r of status) {
    assert.equal(r.status, "confirmed");
    assert.equal(r.pay, r.id === c.enrolmentId ? "paid" : "covered");
  }
  const [{ seats }] =
    await db()`SELECT sum(price_paid_myr)::text AS seats FROM enrolment WHERE class_id = ${classId}`;
  assert.equal(seats, "3120.00");
});

it("the order page learns the seats left; a hidden class tells nothing", async () => {
  const classId = await newClass({ priceMyr: "780.00", capacity: 3 });
  const code = await codeOf(classId);
  assert.equal(await seatsLeftFor(code), 3);
  assert.equal((await register({ classCode: code })).status, 201);
  assert.equal(await seatsLeftFor(code), 2);
  await db()`UPDATE class SET is_public = false WHERE id = ${classId}`;
  assert.equal(await seatsLeftFor(code), null);
});
