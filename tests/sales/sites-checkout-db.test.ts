// lib/sites/checkout: the order form endpoint's logic, with a fake CRM.
import { after } from "node:test";
import assert from "node:assert/strict";
import {
  createFunnel,
  getSite,
  updateSiteSettings,
} from "../../lib/sales/sites/admin.ts";
import { submitOrder, type OrderRaw } from "../../lib/sales/sites/checkout.ts";
import { publishPage } from "../../lib/sales/sites/publish.ts";
import type {
  CrmRegisterInput,
  CrmRegisterResult,
} from "../../lib/sales/sites/crm-api.ts";
import { closeDb, db } from "../../lib/sales/sql.ts";
import { it, newUser } from "./seed.ts";
import { orderPage, setDraftTree } from "./sites-fixtures.ts";

after(closeDb);

const ORDER_ID = "order-1";

async function funnel(
  order: unknown = { classCode: "AI-2026-12", askCompany: true },
  capi = false,
) {
  const m = await newUser("marketing");
  const { siteId } = await createFunnel(m, {
    name: "F",
    language: "en",
    basePath: `/t-${crypto.randomUUID().slice(0, 8)}`,
  });
  let s = (await getSite(m, siteId))!;
  await updateSiteSettings(
    m,
    siteId,
    {
      pixels: {},
      capi,
      paymentMode: "test",
      seo: {},
      privacyUrl: "https://example.com/privacy",
    },
    s.version,
  );
  s = (await getSite(m, siteId))!;
  const [home, pay, thanks] = s.steps;
  await setDraftTree(pay.id, orderPage(ORDER_ID, order));
  assert.equal((await publishPage(m, pay.id, pay.version)).kind, "ok");
  assert.equal((await publishPage(m, thanks.id, thanks.version)).kind, "ok");
  return { pay, thanks, home };
}

const raw = (pageId: string, over: Partial<OrderRaw> = {}): OrderRaw => ({
  pageId,
  formId: ORDER_ID,
  fullName: "Ann Lee",
  email: "ann@example.com",
  phone: "0123456789",
  consentMarketing: true,
  idempotencyKey: crypto.randomUUID(),
  landingUrl: "https://ai.thelead.io/x?utm_id=u1",
  referrer: null,
  ...over,
});

const fakeCrm = (
  result: CrmRegisterResult = {
    kind: "checkout",
    url: "https://checkout.stripe.com/c/1",
  },
) => {
  const calls: CrmRegisterInput[] = [];
  return { calls, crm: async (i: CrmRegisterInput) => (calls.push(i), result) };
};

it("order sends classCode from the published page and the funnel's thank-you returnUrl", async () => {
  const { pay, thanks } = await funnel();
  const { calls, crm } = fakeCrm();
  const r = await submitOrder(raw(pay.id), { clientIp: "1.2.3.4", crm });
  assert.deepEqual(r, {
    kind: "redirect",
    url: "https://checkout.stripe.com/c/1",
  });
  assert.equal(calls[0].classCode, "AI-2026-12");
  assert.equal(calls[0].returnUrl, `https://ai.thelead.io${thanks.path}`);
  assert.equal(calls[0].attribution?.utmId, "u1");
});

it("CRM full answer shows full and no redirect", async () => {
  const { pay } = await funnel();
  assert.deepEqual(
    await submitOrder(raw(pay.id), {
      clientIp: null,
      crm: fakeCrm({ kind: "full" }).crm,
    }),
    { kind: "full" },
  );
});

it("closed class, already enrolled and HRDC pass through", async () => {
  const { pay } = await funnel();
  for (const kind of ["closed", "already_enrolled", "hrdc_contact"] as const) {
    assert.deepEqual(
      await submitOrder(raw(pay.id), {
        clientIp: null,
        crm: fakeCrm({ kind }).crm,
      }),
      { kind },
    );
  }
});

it("class code in the request body is ignored", async () => {
  const { pay } = await funnel();
  const { calls, crm } = fakeCrm();
  await submitOrder(
    {
      ...raw(pay.id),
      classCode: "EVIL",
      returnUrl: "https://evil.example",
    } as OrderRaw,
    { clientIp: null, crm },
  );
  assert.equal(calls[0].classCode, "AI-2026-12");
  assert.match(calls[0].returnUrl ?? "", /^https:\/\/ai\.thelead\.io\//);
});

it("company is sent only when the form asks for it", async () => {
  const { pay } = await funnel({ classCode: "C1", askCompany: false });
  const { calls, crm } = fakeCrm();
  await submitOrder(raw(pay.id, { companyName: "Acme" }), {
    clientIp: null,
    crm,
  });
  assert.equal(calls[0].companyName, undefined);
});

it("a page that is not the checkout step, or an unknown form, is not found", async () => {
  const { pay, home } = await funnel();
  const { crm } = fakeCrm();
  assert.deepEqual(await submitOrder(raw(home.id), { clientIp: null, crm }), {
    kind: "not_found",
  });
  assert.deepEqual(
    await submitOrder(raw(pay.id, { formId: "nope" }), { clientIp: null, crm }),
    { kind: "not_found" },
  );
});

it("CRM error returns the error kind", async () => {
  const { pay } = await funnel();
  const r = await submitOrder(raw(pay.id), {
    clientIp: null,
    crm: fakeCrm({ kind: "error" }).crm,
  });
  assert.equal(r.kind, "error");
});

it("an unpublished thank-you step means not_found, not a return to the holding page", async () => {
  const { pay, thanks } = await funnel();
  const { calls, crm } = fakeCrm();
  await db()`UPDATE sales.site_page SET active_version_id = NULL WHERE id = ${thanks.id}`;
  assert.deepEqual(await submitOrder(raw(pay.id), { clientIp: null, crm }), {
    kind: "not_found",
  });
  assert.equal(calls.length, 0);
});

const multi = {
  classCode: "",
  classCodes: ["AI-KL-12", "AI-JB-01"],
  askCompany: false,
};

it("multi-intake: the visitor's pick is sent when it is one of the block's classes", async () => {
  const { pay } = await funnel(multi);
  const { calls, crm } = fakeCrm();
  const r = await submitOrder(raw(pay.id, { classCode: "AI-JB-01" }), {
    clientIp: null,
    crm,
  });
  assert.equal(r.kind, "redirect");
  assert.equal(calls[0].classCode, "AI-JB-01");
  assert.equal(calls[0].formName, "order:AI-JB-01");
});

it("multi-intake: a missing or foreign class code is refused and never reaches the CRM", async () => {
  const { pay } = await funnel(multi);
  const { calls, crm } = fakeCrm();
  assert.deepEqual(await submitOrder(raw(pay.id), { clientIp: null, crm }), {
    kind: "invalid",
    fields: { classCode: "required" },
  });
  assert.deepEqual(
    await submitOrder(raw(pay.id, { classCode: "EVIL" }), {
      clientIp: null,
      crm,
    }),
    { kind: "invalid", fields: { classCode: "invalid" } },
  );
  assert.equal(calls.length, 0);
});

it("order answers reach the CRM as message lines; an HRDC choice sets hrdcIntended", async () => {
  const custom = [
    {
      key: "funding",
      label: "Funding",
      kind: "choice",
      options: ["Self-funded", "HRDC"],
      hrdcOption: "HRDC",
      required: true,
    },
    { key: "pax", label: "Pax", kind: "pax" },
  ];
  const { pay } = await funnel({ classCode: "C1", askCompany: false, custom });
  const { calls, crm } = fakeCrm();
  await submitOrder(raw(pay.id, { answers: { funding: "HRDC", pax: "5" } }), {
    clientIp: null,
    crm,
  });
  assert.equal(calls[0].message, "Funding: HRDC\nPax: 5");
  assert.equal(calls[0].hrdcIntended, true);
  assert.deepEqual(await submitOrder(raw(pay.id), { clientIp: null, crm }), {
    kind: "invalid",
    fields: { funding: "required" },
  });
  assert.equal(calls.length, 1);
});

// ---- Embedded card form and two-person tickets ----

const TWO = {
  classCode: "",
  classCodes: ["SOLO-1", "PAIR-2"],
  seats: [1, 2],
  askCompany: false,
};
const pal = {
  fullName: "Lim Wei",
  email: "wei@example.com",
  phone: "0187654321",
};

it("the order's value reaches the visitor and the server InitiateCheckout, in MYR", async () => {
  const { pay } = await funnel(undefined, true);
  const { crm } = fakeCrm({
    kind: "checkout",
    url: "https://checkout.stripe.com/c/1",
    valueMyr: 780,
  });
  const order = raw(pay.id);
  const r = await submitOrder(order, { clientIp: null, crm });
  assert.deepEqual(r, {
    kind: "redirect",
    url: "https://checkout.stripe.com/c/1",
    valueMyr: 780,
  });
  const [e] =
    await db()`SELECT payload FROM sales.capi_event WHERE event_id = ${`checkout:${order.idempotencyKey}`}`;
  assert.equal(e.payload.event_name, "InitiateCheckout");
  assert.deepEqual(e.payload.custom_data, { currency: "MYR", value: 780 });
});

it("an embedded answer from the CRM reaches the visitor as the card form", async () => {
  const { pay } = await funnel();
  const embedded = {
    kind: "embedded",
    clientSecret: "cs_test_a_secret_b",
    publishableKey: "pk_test_abc",
    uiMode: "embedded_page",
  } as const;
  const { calls, crm } = fakeCrm(embedded);
  assert.deepEqual(
    await submitOrder(raw(pay.id), { clientIp: null, crm }),
    embedded,
  );
  assert.equal(calls[0].embedded, true);
});

it("a two-person ticket needs the second participant, checked on the server", async () => {
  const { pay } = await funnel(TWO);
  const { calls, crm } = fakeCrm();
  const missing = await submitOrder(raw(pay.id, { classCode: "PAIR-2" }), {
    clientIp: null,
    crm,
  });
  assert.equal(missing.kind, "invalid");
  assert.equal(calls.length, 0);
  const same = await submitOrder(
    raw(pay.id, {
      classCode: "PAIR-2",
      companion: { ...pal, email: "ANN@example.com" },
    }),
    { clientIp: null, crm },
  );
  assert.equal(same.kind, "invalid");
  const ok = await submitOrder(
    raw(pay.id, { classCode: "PAIR-2", companion: pal }),
    { clientIp: null, crm },
  );
  assert.equal(ok.kind, "redirect");
  assert.deepEqual(calls[0].companion, pal);
  assert.match(calls[0].message ?? "", /Second participant: Lim Wei/);
});

it("a one-person ticket ignores any companion the request carries", async () => {
  const { pay } = await funnel(TWO);
  const { calls, crm } = fakeCrm();
  const r = await submitOrder(
    raw(pay.id, { classCode: "SOLO-1", companion: pal }),
    { clientIp: null, crm },
  );
  assert.equal(r.kind, "redirect");
  assert.equal(calls[0].companion, undefined);
});

it("a second participant who is already registered is refused before payment", async () => {
  const { pay } = await funnel(TWO);
  const r = await submitOrder(
    raw(pay.id, { classCode: "PAIR-2", companion: pal }),
    { clientIp: null, crm: fakeCrm({ kind: "companion_unavailable" }).crm },
  );
  assert.deepEqual(r, {
    kind: "invalid",
    fields: { companionEmail: "already_registered" },
  });
});
