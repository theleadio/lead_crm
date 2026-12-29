// Shawn, 29 Dec: a company can pay on the checkout page, giving what its
// e-invoice needs, and its contact person can pay without taking a seat. End
// to end: order endpoint, register step, Stripe webhook. Stripe is faked.
import { after } from "node:test";
import assert from "node:assert/strict";
import { handleRegister } from "../../lib/public/handlers.ts";
import type {
  CheckoutInput,
  CheckoutResult,
} from "../../lib/payments/checkout.ts";
import { paxMetadata } from "../../lib/payments/checkout.ts";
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

const ORDER_ID = "order-company";
const KEY = "test-key-0123456789abcdef";
const ENV = {
  PUBLIC_API_KEY: KEY,
  RATE_LIMIT_SECRET: "rl-secret-0123456789abcdef",
  PUBLIC_ALLOWED_ORIGINS: "https://thelead.io",
  APP_BASE_URL: "https://lead.test",
  STRIPE_SECRET_KEY: "sk_test_x",
};

let n = 0;
const ip = () => `10.79.${(++n >> 8) & 255}.${n & 255}`;
const email = () => `${crypto.randomUUID()}@example.com`;
const phone = () => `012${Math.floor(1_000_000 + Math.random() * 8_999_999)}`;
const pal = () => ({ fullName: "Lim Wei", email: email(), phone: phone() });
const billing = () => ({
  companyName: "Acme Sdn Bhd",
  registrationNo: `2026${Math.floor(10_000_000 + Math.random() * 89_999_999)}`,
  tin: "C2584563200",
  street: "1 Jalan Test",
  postcode: "50000",
  city: "Kuala Lumpur",
  state: "Kuala Lumpur",
  billingEmail: "finance@acme.example",
});

async function sold() {
  const classId = await newClass({ priceMyr: "780.00", capacity: 30 });
  const [{ code }] = await db()`SELECT code FROM class WHERE id = ${classId}`;
  const m = await newUser("marketing");
  const { siteId } = await createFunnel(m, {
    name: "C",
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
    }),
  );
  assert.equal((await publishPage(m, pay.id, pay.version)).kind, "ok");
  assert.equal((await publishPage(m, thanks.id, thanks.version)).kind, "ok");
  return { code: code as string, classId, pageId: pay.id };
}

async function register(body: Record<string, unknown>) {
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
        fullName: "Hana Rahman",
        email: email(),
        phone: phone(),
        hrdcIntended: false,
        ...body,
      }),
    }),
    {
      env: ENV,
      captcha: async () => true,
      checkout: async (i: CheckoutInput): Promise<CheckoutResult> => {
        calls.push(i);
        return {
          kind: "ok",
          id: `cs_co_${crypto.randomUUID()}`,
          url: "https://pay.test/1",
        };
      },
    },
  );
  const out = (await res.json()) as { personId: string; dealId: string };
  return { status: res.status, out, call: calls[0] };
}

const seats = async (classId: string) =>
  await db()`
    SELECT e.id, e.person_id, e.booker_person_id, e.payer_type, e.status,
           e.price_paid_myr::text AS price, ${paymentStatusSql(db())} AS paid
    FROM enrolment e WHERE e.class_id = ${classId}
    ORDER BY e.price_paid_myr DESC`;

async function pay(call: CheckoutInput) {
  const metadata: Record<string, string> = {
    enrolment_id: call.enrolmentId,
    class_id: call.classId,
    deal_id: call.dealId,
    ...paxMetadata(call.companionEnrolmentIds ?? []),
  };
  const event: StripeEvent = {
    id: `evt_co_${crypto.randomUUID()}`,
    type: "checkout.session.completed",
    created: Math.floor(Date.now() / 1000),
    data: {
      object: {
        id: `cs_${crypto.randomUUID()}`,
        payment_intent: `pi_${crypto.randomUUID()}`,
        payment_status: "paid",
        currency: "myr",
        amount_total: Math.round(Number(call.amountMyr) * 100),
        client_reference_id: call.enrolmentId,
        metadata,
        customer_details: { email: "finance@acme.example", name: "Acme" },
      },
    },
  };
  const fetchImpl = (async () =>
    Response.json({
      data: [{ payment_method_details: { type: "card" } }],
    })) as unknown as typeof fetch;
  return processStripeEvent(event, { secretKey: "sk_test_fake", fetchImpl });
}

it("a contact person pays for 2 without taking a seat", async () => {
  await newUser("super_admin");
  const c = await sold();
  const b = billing();
  const r = await register({
    classCode: c.code,
    billing: b,
    attending: false,
    companions: [pal(), pal()],
    pax: 2,
    pairTicket: { pageId: c.pageId, formId: ORDER_ID },
  });
  assert.equal(r.status, 201);
  assert.equal(r.call.amountMyr, "1560.00");
  assert.equal(r.call.quantity, 2);

  let rows = await seats(c.classId);
  assert.equal(rows.length, 2);
  assert.ok(rows.every((x) => x.person_id !== r.out.personId));
  assert.ok(rows.every((x) => x.booker_person_id === r.out.personId));
  assert.ok(rows.every((x) => x.payer_type === "company"));
  assert.equal(rows[0].price, "1560.00");
  assert.equal(rows[0].id, r.call.enrolmentId);

  await pay(r.call);
  rows = await seats(c.classId);
  assert.ok(rows.every((x) => x.status === "confirmed"));
  assert.deepEqual(
    rows.map((x) => x.paid),
    ["paid", "covered"],
  );

  const [bill] = await db()`
    SELECT b.company_name, b.tin, co.registration_no FROM enrolment_billing b
    JOIN company co ON co.id = b.company_id
    WHERE b.enrolment_id = ${r.call.enrolmentId}`;
  assert.equal(bill.company_name, "Acme Sdn Bhd");
  assert.equal(bill.registration_no, b.registrationNo);
  const [deal] = await db()`SELECT stage FROM deal WHERE id = ${r.out.dealId}`;
  assert.equal(deal.stage, "won");
});

it("a contact person who is not coming can buy a single seat", async () => {
  const c = await sold();
  const r = await register({
    classCode: c.code,
    billing: billing(),
    attending: false,
    companion: pal(),
  });
  assert.equal(r.status, 201);
  assert.equal(r.call.amountMyr, "780.00");
  const rows = await seats(c.classId);
  assert.equal(rows.length, 1);
  assert.notEqual(rows[0].person_id, r.out.personId);
  assert.equal(rows[0].booker_person_id, r.out.personId);
});

it("a company buyer who attends holds their own seat, and a known company is not changed", async () => {
  const b = billing();
  const c = await sold();
  await register({ classCode: c.code, billing: b });
  const again = await register({
    classCode: c.code,
    billing: { ...b, companyName: "Other name" },
  });
  assert.equal(again.status, 201);
  const companies = await db()`
    SELECT legal_name FROM company WHERE registration_no = ${b.registrationNo}`;
  assert.deepEqual(
    companies.map((x) => x.legal_name),
    ["Acme Sdn Bhd"],
  );
  const rows = await seats(c.classId);
  assert.ok(rows.every((x) => x.booker_person_id === null));
});

it("without company details nobody can pay without a seat", async () => {
  const c = await sold();
  const r = await register({
    classCode: c.code,
    attending: false,
    companion: pal(),
  });
  assert.equal(r.status, 201);
  // Read as before: a two-person ticket, buyer included.
  assert.equal((await seats(c.classId)).length, 2);
});

it("the order endpoint sends company details and lists every attendee", async () => {
  const c = await sold();
  const calls: CrmRegisterInput[] = [];
  const crm = async (i: CrmRegisterInput): Promise<CrmRegisterResult> => (
    calls.push(i),
    { kind: "checkout", url: "https://checkout.stripe.com/c/1" }
  );
  const raw = (over: Partial<OrderRaw>): OrderRaw => ({
    pageId: c.pageId,
    formId: ORDER_ID,
    fullName: "Hana Rahman",
    email: "hana@example.com",
    phone: "0123000111",
    consentMarketing: false,
    idempotencyKey: crypto.randomUUID(),
    landingUrl: "https://ai.thelead.io/x",
    referrer: null,
    ...over,
  });
  const people = [pal(), pal()];
  const ok = await submitOrder(
    raw({
      billing: billing(),
      attending: false,
      pax: 2,
      companions: people,
    }),
    { clientIp: null, crm },
  );
  assert.equal(ok.kind, "redirect");
  assert.deepEqual(calls[0].companions, people);
  assert.equal(calls[0].pax, 2);
  assert.equal(calls[0].attending, false);
  assert.equal(calls[0].companyName, "Acme Sdn Bhd");
  assert.match(String(calls[0].message), /Company paying: Acme Sdn Bhd/);
  assert.match(
    String(calls[0].message),
    /Participant 1: Lim Wei|Second participant/,
  );

  const bad = await submitOrder(
    raw({ billing: { ...billing(), tin: "1", city: "" } }),
    { clientIp: null, crm },
  );
  assert.deepEqual(bad, {
    kind: "invalid",
    fields: { billing_tin: "invalid", billing_city: "required" },
  });
  assert.equal(calls.length, 1);
});
