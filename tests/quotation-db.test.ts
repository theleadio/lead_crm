// Company quotations against the database (lib/quotations). Bukku, Resend and
// Stripe are faked; each test rolls back. Skipped without DATABASE_URL.
import { after } from "node:test";
import assert from "node:assert/strict";
import type { Bukku } from "../lib/bukku/client.ts";
import {
  clashes,
  dealSides,
  moveSide,
  quotationStart,
} from "../lib/quotations/clash.ts";
import { sweepAdLeads } from "../lib/deals/ad-leads.ts";
import { updateDeal } from "../lib/deals/detail-service.ts";
import { moveDealStage } from "../lib/deals/stage-service.ts";
import type { CheckoutInput } from "../lib/payments/checkout.ts";
import { paxMetadata } from "../lib/payments/checkout.ts";
import {
  cancelQuotation,
  canSendQuotation,
  changePax,
  listQuotations,
  markPaid,
  payOnline,
  quotationByToken,
  requestQuotation,
  saveAttendees,
  saveCompanyIds,
  sendQuotation,
  startQuotation,
  updateCompany,
  uploadSlip,
} from "../lib/quotations/service.ts";
import { processStripeEvent } from "../lib/sales/payments/stripe-webhook.ts";
import { closeDb, db } from "../lib/sql.ts";
import { it, newClass, newUser } from "./seed.ts";

after(closeDb);
process.env.APP_BASE_URL ??= "https://crm.test";

const env = {
  RESEND_API_KEY: "re_test",
  EMAIL_FROM: "LEAD <hi@lead.test>",
  APP_BASE_URL: "https://crm.test",
  STRIPE_SECRET_KEY: "sk_test_fake",
};

// Just enough of Bukku: contacts, one product, quotes. No PDF page.
function fakeBukku() {
  const quotes: Record<string, unknown>[] = [];
  const contacts: Record<string, unknown>[] = [];
  const posted: Record<string, unknown>[] = [];
  const json = (v: unknown) => new Response(JSON.stringify(v));
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const u = new URL(url);
    const body = init?.body ? JSON.parse(init.body as string) : null;
    if (u.pathname === "/contacts" && body) {
      const contact = {
        id: contacts.length + 1,
        legal_name: body.legal_name,
        billing_party: null,
        is_archived: false,
      };
      contacts.push(contact);
      return json({ contact });
    }
    if (u.pathname === "/contacts")
      return json({ contacts, paging: { total: contacts.length } });
    if (u.pathname === "/products")
      return json({
        products: [{ id: 9, name: "Full Stack 360", is_archived: false }],
      });
    if (u.pathname === "/products/9")
      return json({
        product: {
          id: 9,
          name: "Full Stack 360",
          sale_account_id: 1,
          sale_tax_code_id: 2,
          units: [{ id: 3, is_base: true, is_sale_default: true }],
        },
      });
    if (u.pathname === "/sales/quotes" && body) {
      posted.push(body);
      const line = body.form_items[0];
      const transaction = {
        id: quotes.length + 100,
        number: `QT-T${quotes.length + 1}`,
        date: body.date,
        amount: line.unit_price * line.quantity,
        status: "ready",
        contact_id: body.contact_id,
        short_link: null,
      };
      quotes.push(transaction);
      return json({ transaction });
    }
    if (u.pathname === "/sales/quotes") return json({ transactions: quotes });
    const id = Number(u.pathname.split("/").pop());
    return json({ transaction: quotes.find((q) => q.id === id) });
  }) as typeof fetch;
  const bukku: Bukku = {
    api: "https://bukku.test",
    subdomain: "t",
    token: "t",
    remarks: "Bank-in to: TEST BANK 123",
    fetchImpl,
  };
  return { bukku, posted };
}

function fakeResend(ok = true) {
  const sent: { to: string[]; text: string; subject: string }[] = [];
  const fetchImpl = (async (_url: string, init?: RequestInit) => {
    sent.push(JSON.parse(init!.body as string));
    return new Response("{}", { status: ok ? 200 : 500 });
  }) as typeof fetch;
  return { sent, fetchImpl };
}

const tag = () => crypto.randomUUID().slice(0, 8);

async function ask(pax: number, over: { capacity?: number } = {}) {
  const classId = await newClass({
    priceMyr: "3480",
    capacity: over.capacity ?? 20,
  });
  const [cls] = await db()`
    UPDATE class SET code = code WHERE id = ${classId} RETURNING code, course_id`;
  await db()`UPDATE course SET track = 'certification' WHERE id = ${cls.course_id}`;
  const t = tag();
  const r = await requestQuotation({
    classCode: cls.code,
    pax,
    idempotencyKey: `q-${crypto.randomUUID()}`,
    contact: {
      fullName: `Contact ${t}`,
      email: `contact-${t}@lead.test`,
      phone: "+60123456789",
    },
    billing: {
      companyName: `Test ${t} Sdn Bhd`,
      registrationNo: `REG${t}`,
      tin: "C1234567890",
      sstNo: "",
      street: "1 Jalan Test",
      postcode: "50000",
      city: "Kuala Lumpur",
      state: "KL",
      billingEmail: `accounts-${t}@lead.test`,
    },
  });
  return { r, t, classId };
}

const seats = (classId: string) => db()`
  SELECT e.id, e.status, e.price_paid_myr::text AS price, e.booker_person_id,
         p.email
  FROM enrolment e JOIN person p ON p.id = e.person_id
  WHERE e.class_id = ${classId} ORDER BY e.price_paid_myr DESC, p.email`;

const people = (t: string, n: number) =>
  Array.from({ length: n }, (_, i) => ({
    fullName: `Pax ${i + 1} ${t}`,
    email: `pax${i + 1}-${t}@lead.test`,
    phone: `+6012345670${i}`,
  }));

async function sent(pax: number, unitPrice = "3280.00") {
  const asked = await ask(pax);
  assert.ok(asked.r.ok);
  const token = asked.r.token;
  const q = (await quotationByToken(token))!;
  const staff = await newUser("finance");
  const b = fakeBukku();
  const mail = fakeResend();
  const out = await sendQuotation(
    { id: q.id, version: q.version, unitPrice, product: "Full Stack 360" },
    staff,
    { bukku: b.bukku, env, fetchImpl: mail.fetchImpl },
  );
  assert.ok(out.ok, JSON.stringify(out));
  return { ...asked, token, staff, b, mail };
}

it("a request emails nothing, holds no seat and takes the group price", async () => {
  const { r, classId } = await ask(5);
  assert.ok(r.ok);
  const q = (await quotationByToken(r.token))!;
  assert.equal(q.status, "requested");
  assert.equal(q.unit, "3280.00");
  assert.equal(q.total, "16400.00");
  assert.equal(q.number, null);
  assert.equal((await seats(classId)).length, 0);
  const [deal] = await db()`
    SELECT funding_type, headcount, amount_myr::text AS amount, company_id
    FROM deal WHERE id = ${q.dealId}`;
  assert.equal(deal.funding_type, "company");
  assert.equal(deal.headcount, 5);
  assert.equal(deal.amount, "16400.00");
  assert.ok(deal.company_id);
});

it("a known phone number doesn't send the quotation to, or show, the stored email", async () => {
  await db()`
    INSERT INTO person (full_name, email, phone, phone_e164)
    VALUES ('Stored Name', 'stored@lead.test', '+60123456789', '+60123456789')`;
  const { r, t } = await ask(1);
  assert.ok(r.ok);
  const q = (await quotationByToken(r.token))!;
  assert.equal(q.contactEmail, `contact-${t}@lead.test`);
  assert.equal(q.contactName, `Contact ${t}`);
});

it("asking for more pax than the seats left is refused", async () => {
  const { r } = await ask(4, { capacity: 3 });
  assert.equal(r.ok, false);
});

it("staff send it at their own price, once", async () => {
  const { r, t } = await ask(2);
  assert.ok(r.ok);
  const q = (await quotationByToken(r.token))!;
  const b = fakeBukku();
  const mail = fakeResend();
  const deps = { bukku: b.bukku, env, fetchImpl: mail.fetchImpl };
  const input = {
    id: q.id,
    version: q.version,
    unitPrice: "3000",
    product: "Full Stack 360",
  };
  // Not sales, operations or a super admin who isn't named.
  for (const role of ["sales", "operations", "super_admin"] as const) {
    const other = await newUser(role);
    assert.equal((await sendQuotation(input, other, deps)).ok, false);
  }
  assert.equal(mail.sent.length, 0);

  const staff = await newUser("super_admin");
  await db()`
    INSERT INTO app_setting (key, value)
    VALUES ('quotation_senders', ${db().json([staff.id])})
    ON CONFLICT (key) DO UPDATE SET value = excluded.value`;
  assert.ok((await sendQuotation(input, staff, deps)).ok);
  // The same screen pressed again is stale.
  assert.equal((await sendQuotation(input, staff, deps)).ok, false);
  assert.equal(b.posted.length, 1);
  assert.equal(mail.sent.length, 1);
  assert.deepEqual(mail.sent[0].to, [
    `contact-${t}@lead.test`,
    `accounts-${t}@lead.test`,
  ]);
  assert.match(mail.sent[0].text, /TEST BANK 123/);
  assert.match(mail.sent[0].text, /\/quotation\/view\//);
  // The address typed on the form, not one Bukku had.
  assert.equal(
    b.posted[0].billing_party,
    "1 Jalan Test\n50000 Kuala Lumpur\nKL",
  );
  const after = (await quotationByToken(r.token))!;
  assert.deepEqual(
    [after.status, after.number, after.total],
    ["sent", "QT-T1", "6000.00"],
  );
});

it("when the email fails nothing counts as sent, and the retry makes no second quotation", async () => {
  const { r } = await ask(1);
  assert.ok(r.ok);
  const q = (await quotationByToken(r.token))!;
  const staff = await newUser("finance");
  const b = fakeBukku();
  const input = {
    id: q.id,
    version: q.version,
    unitPrice: "3480",
    product: "Full Stack 360",
  };
  const bad = await sendQuotation(input, staff, {
    bukku: b.bukku,
    env,
    fetchImpl: fakeResend(false).fetchImpl,
  });
  assert.equal(bad.ok, false);
  const now = (await quotationByToken(r.token))!;
  assert.deepEqual([now.status, now.number], ["requested", null]);
  const mail = fakeResend();
  assert.ok(
    (
      await sendQuotation({ ...input, version: now.version }, staff, {
        bukku: b.bukku,
        env,
        fetchImpl: mail.fetchImpl,
      })
    ).ok,
  );
  assert.equal(b.posted.length, 1);
  assert.equal(mail.sent.length, 1);
});

it("attendees: every one named, each with their own email", async () => {
  const { token, t } = await sent(3);
  assert.equal((await saveAttendees(token, people(t, 2))).ok, false);
  const twice = people(t, 3);
  twice[2].email = twice[0].email;
  assert.equal((await saveAttendees(token, twice)).ok, false);
  const onePhone = people(t, 3);
  onePhone[2].phone = onePhone[0].phone;
  assert.equal((await saveAttendees(token, onePhone)).ok, false);
  assert.ok((await saveAttendees(token, people(t, 3))).ok);
});

it("online payment holds a seat each and the Stripe webhook confirms them all", async () => {
  const { token, t, classId } = await sent(3);
  const list = people(t, 3);
  // The contact person attends too, listed second.
  list[1] = {
    ...list[1],
    email: `contact-${t}@lead.test`,
    phone: "+60123456789",
  };
  assert.ok((await saveAttendees(token, list)).ok);
  const calls: CheckoutInput[] = [];
  const deps = {
    env,
    checkout: async (i: CheckoutInput) => {
      calls.push(i);
      return { kind: "ok" as const, id: "cs_test", url: "https://pay.test/x" };
    },
  };
  assert.ok((await payOnline(token, deps)).ok);
  assert.ok((await payOnline(token, deps)).ok);
  assert.equal(calls[0].amountMyr, "9840.00");
  assert.equal(calls[0].companionEnrolmentIds?.length, 2);
  // A second press holds the same seats until the same time.
  assert.equal(calls[1].enrolmentId, calls[0].enrolmentId);
  assert.equal(+calls[1].expiresAt, +calls[0].expiresAt);
  const held = await seats(classId);
  assert.deepEqual(
    held.map((s) => s.status),
    ["reserved", "reserved", "reserved"],
  );

  const out = await processStripeEvent(
    {
      id: `evt_${tag()}`,
      type: "checkout.session.completed",
      created: Math.floor(Date.now() / 1000),
      data: {
        object: {
          id: `cs_${tag()}`,
          payment_intent: `pi_${tag()}`,
          payment_status: "paid",
          currency: "myr",
          amount_total: 984000,
          metadata: {
            enrolment_id: calls[0].enrolmentId,
            ...paxMetadata(calls[0].companionEnrolmentIds!),
          },
          customer_details: {},
        },
      },
    },
    {
      secretKey: "sk_test_fake",
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            data: [{ payment_method_details: { type: "card" } }],
          }),
        )) as typeof fetch,
    },
  );
  assert.equal(out.kind, "recorded", JSON.stringify(out));
  assert.deepEqual(
    (await seats(classId)).map((s) => s.status),
    ["confirmed", "confirmed", "confirmed"],
  );
  assert.equal((await quotationByToken(token))!.status, "paid");
});

it("online payment takes over waiting seats and the webhook confirms them", async () => {
  const { token, t, classId } = await sent(3);
  const list = people(t, 3);
  // The contact person attends too, listed second.
  list[1] = {
    ...list[1],
    email: `contact-${t}@lead.test`,
    phone: "+60123456789",
  };
  assert.ok((await saveAttendees(token, list)).ok);
  // The first two were already in the class, waiting for payment.
  for (const p of list.slice(0, 2)) {
    const [person] = await db()`
      INSERT INTO person (full_name, email) VALUES (${p.fullName}, ${p.email})
      ON CONFLICT DO NOTHING RETURNING id`;
    const [known] = person
      ? [person]
      : await db()`SELECT id FROM person WHERE lower(email) = ${p.email}`;
    await db()`
      INSERT INTO enrolment (person_id, class_id, status, payer_type, price_paid_myr)
      VALUES (${known.id}, ${classId}, 'payment_pending', 'self', 0)`;
  }
  const calls: CheckoutInput[] = [];
  const deps = {
    env,
    checkout: async (i: CheckoutInput) => {
      calls.push(i);
      return { kind: "ok" as const, id: "cs_test", url: "https://pay.test/x" };
    },
  };
  assert.ok((await payOnline(token, deps)).ok);
  assert.ok((await payOnline(token, deps)).ok);
  assert.equal(calls[0].amountMyr, "9840.00");
  assert.equal(calls[0].companionEnrolmentIds?.length, 2);
  // A second press holds the same seats until the same time.
  assert.equal(calls[1].enrolmentId, calls[0].enrolmentId);
  assert.equal(+calls[1].expiresAt, +calls[0].expiresAt);
  const held = await seats(classId);
  assert.deepEqual(held.map((s) => s.status).sort(), [
    "payment_pending",
    "payment_pending",
    "reserved",
  ]);

  const out = await processStripeEvent(
    {
      id: `evt_${tag()}`,
      type: "checkout.session.completed",
      created: Math.floor(Date.now() / 1000),
      data: {
        object: {
          id: `cs_${tag()}`,
          payment_intent: `pi_${tag()}`,
          payment_status: "paid",
          currency: "myr",
          amount_total: 984000,
          metadata: {
            enrolment_id: calls[0].enrolmentId,
            ...paxMetadata(calls[0].companionEnrolmentIds!),
          },
          customer_details: {},
        },
      },
    },
    {
      secretKey: "sk_test_fake",
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            data: [{ payment_method_details: { type: "card" } }],
          }),
        )) as typeof fetch,
    },
  );
  assert.equal(out.kind, "recorded", JSON.stringify(out));
  assert.deepEqual(
    (await seats(classId)).map((s) => s.status),
    ["confirmed", "confirmed", "confirmed"],
  );
  assert.equal((await quotationByToken(token))!.status, "paid");
});

it("a class that has closed takes no online payment", async () => {
  const { token, t, classId } = await sent(1);
  assert.ok((await saveAttendees(token, people(t, 1))).ok);
  await db()`UPDATE class SET status = 'cancelled' WHERE id = ${classId}`;
  const out = await payOnline(token, {
    env,
    checkout: async () => assert.fail("must not reach Stripe"),
  });
  assert.equal(out.ok, false);
  assert.equal((await seats(classId)).length, 0);
});

it("a transfer slip then Mark paid: one payment, everyone confirmed", async () => {
  const { token, t, classId } = await sent(2);
  assert.ok((await saveAttendees(token, people(t, 2))).ok);
  const store = async () => "support/test-slip";
  assert.equal(
    (await uploadSlip(token, new TextEncoder().encode("<html>"), store)).ok,
    false,
  );
  assert.ok(
    (await uploadSlip(token, new TextEncoder().encode("%PDF-1.4"), store)).ok,
  );
  const q = (await quotationByToken(token))!;
  assert.equal(q.status, "slip_received");
  const [today] = await db()`
    SELECT (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date::text AS d`;
  const input = { id: q.id, version: q.version, paidOn: today.d };
  assert.equal((await markPaid(input, await newUser("sales"))).ok, false);
  const finance = await newUser("finance");
  const done = await markPaid(input, finance);
  assert.ok(done.ok, JSON.stringify(done));
  assert.equal((await markPaid(input, finance)).ok, false);
  const made = await seats(classId);
  assert.deepEqual(
    made.map((s) => [s.status, s.price]),
    [
      ["confirmed", "6560.00"],
      ["confirmed", "0.00"],
    ],
  );
  const pays = await db()`
    SELECT method, amount_myr::text AS amount, reference_no, proof_file_key
    FROM payment WHERE enrolment_id = ANY (${made.map((s) => s.id as string)})`;
  assert.deepEqual(
    pays.map((p) => ({ ...p })),
    [
      {
        method: "bank_transfer",
        amount: "6560.00",
        reference_no: "QT-T1",
        proof_file_key: "support/test-slip",
      },
    ],
  );
  const list = await listQuotations(finance);
  assert.equal(list.find((x) => x.id === q.id)?.status, "paid");
});

it("Mark paid on a class that filled up changes nothing", async () => {
  const { token, t, classId, staff } = await sent(2);
  assert.ok((await saveAttendees(token, people(t, 2))).ok);
  await db()`UPDATE class SET capacity = 1 WHERE id = ${classId}`;
  const q = (await quotationByToken(token))!;
  const [today] = await db()`
    SELECT (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date::text AS d`;
  const out = await markPaid(
    { id: q.id, version: q.version, paidOn: today.d },
    staff,
  );
  assert.equal(out.ok, false);
  assert.equal((await quotationByToken(token))!.status, "sent");
  assert.equal((await seats(classId)).length, 0);
});

it("finance starts one in the CRM, names optional, and it waits for the send", async () => {
  const classId = await newClass({ priceMyr: "3480" });
  const [cls] = await db()`
    UPDATE class SET code = code WHERE id = ${classId} RETURNING code, course_id`;
  await db()`UPDATE course SET track = 'certification' WHERE id = ${cls.course_id}`;
  const finance = await newUser("finance");
  const t = tag();
  const input = (attendees: ReturnType<typeof people>) => ({
    classCode: cls.code as string,
    pax: 2,
    idempotencyKey: `s-${crypto.randomUUID()}`,
    contact: {
      fullName: `Contact ${t}`,
      email: `contact-${t}@lead.test`,
      phone: "+60123456789",
    },
    billing: {
      companyName: `Staff ${t} Sdn Bhd`,
      registrationNo: `REG${t}`,
      tin: "C1234567890",
      sstNo: "",
      street: "1 Jalan Test",
      postcode: "50000",
      city: "Kuala Lumpur",
      state: "KL",
      billingEmail: `accounts-${t}@lead.test`,
    },
    attendees,
  });
  const empty = { fullName: "", email: "", phone: "" };

  for (const role of ["operations", "marketing"] as const) {
    const other = await newUser(role);
    assert.equal(
      (await startQuotation(input([empty, empty]), other)).ok,
      false,
    );
  }

  // A half-filled name list makes nothing.
  const half = await startQuotation(input([people(t, 1)[0], empty]), finance);
  assert.ok(!half.ok && half.fields?.fullName_1);
  const [none] = await db()`
    SELECT count(*)::int AS n FROM company WHERE legal_name = ${`Staff ${t} Sdn Bhd`}`;
  assert.equal(none.n, 0);

  const bare = await startQuotation(input([empty, empty]), finance);
  assert.ok(bare.ok);
  assert.equal((await quotationByToken(bare.token))!.attendees, null);
  // Names can go in before the send; payment can't.
  assert.ok((await saveAttendees(bare.token, people(t, 2))).ok);
  const q = (await quotationByToken(bare.token))!;
  assert.equal(q.status, "requested");
  assert.equal(q.attendees?.length, 2);
  assert.equal(
    (await payOnline(bare.token, { checkout: undefined! })).ok,
    false,
  );
});

it("takes over a seat waiting for payment; SSM, TIN and phone may be left out", async () => {
  const classId = await newClass({ priceMyr: "780" });
  const [cls] = await db()`
    UPDATE class SET code = code WHERE id = ${classId} RETURNING code`;
  const finance = await newUser("finance");
  const t = tag();
  // "-" and "N/A" mean none on the staff form.
  const someone = { ...people(t, 1)[0], phone: "-" };
  const r = await startQuotation(
    {
      classCode: cls.code as string,
      pax: 1,
      idempotencyKey: `s-${crypto.randomUUID()}`,
      contact: someone,
      copyTo: `pic-${t}@lead.test`,
      billing: {
        companyName: `Gov ${t}`,
        registrationNo: "N/A",
        tin: "-",
        sstNo: "",
        street: "1 Jalan Test",
        postcode: "62100",
        city: "Putrajaya",
        state: "Putrajaya",
        billingEmail: someone.email,
      },
      attendees: [someone],
    },
    finance,
  );
  assert.ok(r.ok);
  // The sheet had already put them in the class, waiting for payment.
  const [seat] = await db()`
    INSERT INTO enrolment (person_id, class_id, status, payer_type, price_paid_myr)
    SELECT contact_id, ${classId}, 'payment_pending', 'self', 0
    FROM company_quotation WHERE token = ${r.token}
    RETURNING id`;

  const { bukku } = fakeBukku();
  const mail = fakeResend();
  const q = (await quotationByToken(r.token))!;
  const out = await sendQuotation(
    {
      id: q.id,
      version: q.version,
      unitPrice: "780",
      product: "Full Stack 360",
    },
    finance,
    { bukku, env, fetchImpl: mail.fetchImpl },
  );
  assert.ok(out.ok);
  assert.deepEqual(mail.sent[0].to, [someone.email, `pic-${t}@lead.test`]);

  const pay = async () =>
    markPaid(
      {
        id: q.id,
        version: (await quotationByToken(r.token))!.version,
        paidOn: "2026-01-02",
      },
      finance,
    );
  assert.ok((await pay()).ok);
  const rows = await seats(classId);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, seat.id);
  assert.equal(rows[0].status, "confirmed");
  assert.equal(rows[0].price, "780.00");
  // Added after the money came in, they reach the e-invoice details.
  assert.ok(
    (
      await saveCompanyIds(r.token, {
        registrationNo: `REG${t}`,
        tin: "C1234567890",
      })
    ).ok,
  );
  const [bill] = await db()`
    SELECT tin FROM enrolment_billing WHERE enrolment_id = ${seat.id}`;
  assert.equal(bill.tin, "C1234567890");
});

it("finance corrects the company before sending; others can't", async () => {
  const { token } = await (async () => {
    const { r } = await ask(1);
    assert.ok(r.ok);
    return r;
  })();
  const q = (await quotationByToken(token))!;
  const input = {
    id: q.id,
    version: q.version,
    companyName: "Fixed (Name)",
    street: "2 Jalan Test, 50000 Kuala Lumpur",
    postcode: "50000",
    city: "Kuala Lumpur",
    state: "KL",
    billingEmail: q.billing.billingEmail,
  };
  const sales = await newUser("sales");
  assert.equal((await updateCompany(input, sales)).ok, false);
  const finance = await newUser("finance");
  const open = { ...input, companyName: "Fixed (Name" };
  assert.equal((await updateCompany(open, finance)).ok, false);
  assert.ok((await updateCompany(input, finance)).ok);
  const after = (await quotationByToken(token))!;
  assert.equal(after.billing.companyName, "Fixed (Name)");
  assert.equal(after.billing.tin, q.billing.tin);
  // A stale screen changes nothing.
  assert.equal((await updateCompany(input, finance)).ok, false);
});

it("preview makes it in Bukku and emails nothing; confirm sends that one", async () => {
  const { r } = await ask(1);
  assert.ok(r.ok);
  const staff = await newUser("finance");
  const b = fakeBukku();
  const mail = fakeResend();
  const deps = { bukku: b.bukku, env, fetchImpl: mail.fetchImpl };
  const press = async (over: {
    unitPrice?: string;
    preview?: boolean;
    expect?: string;
  }) => {
    const q = (await quotationByToken(r.token))!;
    return sendQuotation(
      {
        id: q.id,
        version: q.version,
        unitPrice: "3480",
        product: "Full Stack 360",
        ...over,
      },
      staff,
      deps,
    );
  };
  assert.ok((await press({ preview: true })).ok);
  let q = (await quotationByToken(r.token))!;
  assert.deepEqual(
    [q.status, q.number, q.preview?.number, mail.sent.length],
    ["requested", null, "QT-T1", 0],
  );
  // A new price: a second document, and the first is named for voiding.
  const second = await press({ unitPrice: "3000", preview: true });
  assert.equal(second.ok && second.stale, "QT-T1");
  // Confirming the old preview, or another price, sends nothing.
  assert.equal((await press({ expect: "QT-T1" })).ok, false);
  assert.equal((await press({ unitPrice: "2900", expect: "QT-T2" })).ok, false);
  assert.equal(mail.sent.length, 0);
  assert.ok((await press({ unitPrice: "3000", expect: "QT-T2" })).ok);
  q = (await quotationByToken(r.token))!;
  assert.deepEqual(
    [q.status, q.number, q.preview, b.posted.length, mail.sent.length],
    ["sent", "QT-T2", null, 2, 1],
  );
});

it("a second one for the same company and class is warned, not made", async () => {
  const { r, classId } = await ask(1);
  assert.ok(r.ok);
  const first = (await quotationByToken(r.token))!;
  const staff = await newUser("finance");
  const input = {
    classCode: first.classCode,
    pax: 1,
    idempotencyKey: `q-${crypto.randomUUID()}`,
    contact: {
      fullName: "Second Person",
      email: `second-${tag()}@lead.test`,
      phone: "",
    },
    // The same company, written another way.
    billing: {
      ...first.billing,
      companyName: first.billing.companyName.replace("Sdn Bhd", "SDN. BHD."),
      sstNo: "",
    },
    attendees: [],
  };
  const warned = await startQuotation(input, staff);
  assert.equal(warned.ok, false);
  assert.ok(!warned.ok && warned.fields?.anyway);
  assert.match(
    warned.ok ? "" : warned.message,
    /non-HRDC quotation, not sent yet/,
  );
  assert.ok((await startQuotation({ ...input, anyway: true }, staff)).ok);
  // Pressed twice: the same one, not a warning about itself.
  assert.ok((await startQuotation(input, staff)).ok);
  const [n] = await db()`
    SELECT count(*)::int AS n FROM company_quotation WHERE class_id = ${classId}`;
  assert.equal(n.n, 2);
});

it("staff leave the invoice email empty: it is the contact's", async () => {
  const classId = await newClass({ priceMyr: "780" });
  const [cls] = await db()`SELECT code FROM class WHERE id = ${classId}`;
  const finance = await newUser("finance");
  const t = tag();
  const input = (email: string) => ({
    classCode: cls.code as string,
    pax: 1,
    idempotencyKey: `e-${crypto.randomUUID()}`,
    contact: { fullName: `Contact ${t}`, email, phone: "" },
    billing: {
      companyName: `Blank ${t} Sdn Bhd`,
      street: "1 Jalan Test",
      postcode: "50000",
      city: "Kuala Lumpur",
      state: "KL",
      billingEmail: "",
    },
    attendees: [],
  });
  const wrong = await startQuotation(input("not-an-email"), finance);
  assert.ok(!wrong.ok && wrong.fields?.email);
  assert.equal(!wrong.ok && wrong.fields?.billingEmail, undefined);

  const made = await startQuotation(input(`blank-${t}@lead.test`), finance);
  assert.ok(made.ok);
  assert.equal(
    (await quotationByToken(made.token))!.billing.billingEmail,
    `blank-${t}@lead.test`,
  );
});

it("one company however it is typed, or by its SSM number", async () => {
  const offer = {
    dealId: "a",
    side: "HRDC" as const,
    company: "Abc (M) Sdn. Bhd.",
    registrationNo: "201901000009 (1312345-X)",
    classId: "c",
    courseId: "k",
    number: null,
  };
  const found = (company: string, registrationNo?: string) =>
    clashes([offer], {
      company,
      registrationNo,
      classId: "c",
      courseId: "k",
    }).length;
  assert.equal(found("ABC(M) SDNBHD"), 1);
  assert.equal(found("abc  m  Sendirian Berhad"), 1);
  assert.equal(found("Abc M Berhad"), 0);
  assert.equal(found("Another Name", "1312345X"), 1);
  assert.equal(found("Another Name", "201901000009"), 1);
  assert.equal(found("Another Name", "201901000010"), 0);
  assert.equal(found("Another Name", "-"), 0);
});

it("a deal on the wrong side moves over, unless something is already made", async () => {
  const { r } = await ask(2);
  assert.ok(r.ok);
  const q = (await quotationByToken(r.token))!;
  const staff = await newUser("finance");
  const deal = async () =>
    (
      await db()`
        SELECT pipeline, funding_type, stage FROM deal WHERE id = ${q.dealId}`
    )[0];

  // Company-paid, nothing in Bukku yet: to HRDC, and its request is dropped.
  assert.deepEqual(await moveSide(q.dealId, staff), { ok: true, to: "HRDC" });
  assert.deepEqual(
    [(await deal()).pipeline, (await deal()).funding_type],
    ["corporate", "hrdc"],
  );
  assert.equal((await quotationByToken(r.token))!.status, "void");

  // And back: the form comes up filled, with no HRDC price on the deal.
  assert.deepEqual(await moveSide(q.dealId, staff), {
    ok: true,
    to: "non-HRDC",
  });
  assert.equal((await deal()).pipeline, "individual");
  const start = (await quotationStart(q.dealId, staff))!;
  assert.equal(start.values.companyName, q.billing.companyName);
  assert.equal(start.values.contactEmail, q.contactEmail);

  await db()`
    UPDATE deal SET pipeline = 'corporate', funding_type = 'hrdc',
      hrdc_quote_id = 1, hrdc_quote_number = 'QT-X' WHERE id = ${q.dealId}`;
  const held = await moveSide(q.dealId, staff);
  assert.equal(held.ok, false);
  assert.equal((await deal()).pipeline, "corporate");
  assert.equal((await dealSides(q.dealId, staff))!.blocked !== null, true);

  // Nor while somebody holds a seat on it.
  await db()`
    UPDATE deal SET hrdc_quote_id = NULL, hrdc_quote_number = NULL
    WHERE id = ${q.dealId}`;
  await db()`
    INSERT INTO enrolment (person_id, class_id, deal_id, status)
    SELECT person_id, ${q.classId}, id, 'reserved' FROM deal
    WHERE id = ${q.dealId}`;
  assert.deepEqual(await moveSide(q.dealId, staff), {
    ok: false,
    message: "People already hold seats on it.",
  });

  // The Funding type field is held by the same things, in both directions.
  const edit = async (fundingType: "company" | "hrdc") => {
    const [d] = await db()`SELECT version FROM deal WHERE id = ${q.dealId}`;
    return updateDeal(q.dealId, { fundingType }, d.version as number, staff);
  };
  const refusedFor = async (fundingType: "company" | "hrdc", why: RegExp) => {
    const res = await edit(fundingType);
    assert.equal(res.kind, "invalid");
    assert.match(res.kind === "invalid" ? res.fields.fundingType : "", why);
  };
  await refusedFor("company", /hold seats/);
  await db()`UPDATE enrolment SET status = 'cancelled' WHERE deal_id = ${q.dealId}`;
  await db()`
    UPDATE deal SET hrdc_quote_number = 'QT-X' WHERE id = ${q.dealId}`;
  await refusedFor("company", /HRDC quotation/);
  await db()`
    UPDATE deal SET pipeline = 'individual', funding_type = 'company',
      hrdc_quote_number = NULL WHERE id = ${q.dealId}`;
  await db()`
    UPDATE company_quotation SET status = 'requested', bukku_quote_number = 'QT-B'
    WHERE deal_id = ${q.dealId}`;
  await refusedFor("hrdc", /in Bukku/);
  assert.equal((await deal()).pipeline, "individual");
});

const reminders = (dealId: string) => db()`
  SELECT title, assigned_user_id, is_cancelled, done_at,
         round(extract(epoch from due_at - created_at) / 86400)::int AS days
  FROM task WHERE deal_id = ${dealId} AND source_key LIKE 'quotation-follow-up:%'
  ORDER BY created_at, title`;

it("sending leaves the sender a reminder for 3 days later; paid withdraws it", async () => {
  const { token, t, staff } = await sent(1, "3480");
  const q = (await quotationByToken(token))!;
  const [first, ...more] = await reminders(q.dealId);
  assert.equal(more.length, 0);
  assert.equal(first.assigned_user_id, staff.id);
  assert.equal(first.days, 3);
  assert.equal(first.done_at, null);
  assert.match(first.title, /QT-T1: Test .* not paid after 3 days/);
  assert.ok((await saveAttendees(token, people(t, 1))).ok);
  const [today] = await db()`
    SELECT (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date::text AS d`;
  const now = (await quotationByToken(token))!;
  assert.ok(
    (await markPaid({ id: q.id, version: now.version, paidOn: today.d }, staff))
      .ok,
  );
  assert.equal((await reminders(q.dealId))[0].is_cancelled, true);
});

it("changed pax takes the live price, can't be paid until resent, keeps names", async () => {
  const { token, t, staff, b, mail } = await sent(2, "3380");
  assert.ok((await saveAttendees(token, people(t, 2))).ok);
  const q = (await quotationByToken(token))!;
  const input = { id: q.id, version: q.version, pax: 3 };
  assert.equal((await changePax(input, await newUser("sales"))).ok, false);
  assert.equal((await changePax({ ...input, pax: 2 }, staff)).ok, false);
  assert.equal((await changePax({ ...input, pax: 999 }, staff)).ok, false);
  assert.ok((await changePax(input, staff)).ok);
  const now = (await quotationByToken(token))!;
  assert.deepEqual(
    [now.status, now.pax, now.unit, now.total, now.number, now.preview],
    ["requested", 3, "3280.00", "9840.00", null, null],
  );
  assert.deepEqual(now.replaced, ["QT-T1"]);
  assert.equal(now.attendees, null);
  assert.equal(now.savedNames.length, 2);
  assert.equal((await payOnline(token, { checkout: undefined! })).ok, false);
  assert.equal((await reminders(q.dealId))[0].is_cancelled, true);
  const [deal] = await db()`
    SELECT headcount, amount_myr::text AS amount FROM deal WHERE id = ${q.dealId}`;
  assert.deepEqual([deal.headcount, deal.amount], [3, "9840.00"]);
  // A new document, previewed and then sent.
  const deps = { bukku: b.bukku, env, fetchImpl: mail.fetchImpl };
  const send = {
    id: q.id,
    version: now.version,
    unitPrice: now.unit,
    product: "Full Stack 360",
  };
  assert.ok((await sendQuotation({ ...send, preview: true }, staff, deps)).ok);
  assert.equal(mail.sent.length, 1);
  // Still waiting after a look: nothing to pay until it is sent.
  const seen = (await quotationByToken(token))!;
  assert.equal(seen.status, "requested");
  assert.ok(
    (
      await sendQuotation(
        { ...send, version: seen.version, expect: "QT-T2" },
        staff,
        deps,
      )
    ).ok,
  );
  assert.equal((await quotationByToken(token))!.number, "QT-T2");
  assert.equal(mail.sent.length, 2);
  const open = (await reminders(q.dealId)).filter((r) => r.done_at === null);
  assert.equal(open.length, 1);
});

it("cancel: the link can't pay, the reminder goes, paid ones stay", async () => {
  const { token, staff } = await sent(1, "3480");
  const q = (await quotationByToken(token))!;
  const input = { id: q.id, version: q.version };
  assert.equal(
    (await cancelQuotation(input, await newUser("sales"))).ok,
    false,
  );
  assert.ok((await cancelQuotation(input, staff)).ok);
  assert.equal((await cancelQuotation(input, staff)).ok, false);
  const now = (await quotationByToken(token))!;
  assert.equal(now.status, "void");
  assert.equal((await saveAttendees(token, [])).ok, false);
  assert.equal((await reminders(q.dealId))[0].is_cancelled, true);
  const [deal] = await db()`SELECT stage FROM deal WHERE id = ${q.dealId}`;
  assert.equal(deal.stage, "new");
});

it("an open deal with no course is this sale; a quoted ad lead is not marked Lost", async () => {
  const classId = await newClass({ priceMyr: "780" });
  const [cls] = await db()`
    UPDATE class SET code = code WHERE id = ${classId} RETURNING code, course_id`;
  const t = tag();
  const email = `ad-${t}@lead.test`;
  const phone = `+6013${String(Date.now()).slice(-7)}`;
  const [person] = await db()`
    INSERT INTO person (full_name, email, phone, phone_e164)
    VALUES (${`Ad ${t}`}, ${email}, ${phone}, ${phone}) RETURNING id`;
  const [touch] = await db()`
    INSERT INTO touchpoint (person_id, channel) VALUES (${person.id}, 'lead_form')
    RETURNING id`;
  const [deal] = await db()`
    INSERT INTO deal (pipeline, stage, person_id, source_touchpoint_id,
                      created_at, stage_changed_at)
    VALUES ('individual', 'new', ${person.id}, ${touch.id},
            now() - interval '1 hour', now() - interval '1 hour')
    RETURNING id`;
  const r = await requestQuotation({
    classCode: cls.code,
    pax: 1,
    idempotencyKey: `q-${crypto.randomUUID()}`,
    contact: { fullName: `Ad ${t}`, email, phone },
    billing: {
      companyName: `Ad ${t} Sdn Bhd`,
      registrationNo: `REG${t}`,
      tin: "C1234567890",
      sstNo: "",
      street: "1 Jalan Test",
      postcode: "50000",
      city: "Kuala Lumpur",
      state: "KL",
      billingEmail: email,
    },
  });
  assert.ok(r.ok, JSON.stringify(r));
  const mine = await db()`
    SELECT id, course_id, class_id FROM deal WHERE person_id = ${person.id}`;
  assert.equal(mine.length, 1);
  assert.deepEqual(
    [mine[0].id, mine[0].course_id, mine[0].class_id],
    [deal.id, cls.course_id, classId],
  );
  // Three days on, with no reply.
  await sweepAdLeads(
    new Date(Date.now() + 72 * 3_600_000),
    new Date(Date.now() - 86_400_000).toISOString(),
  );
  const [after3] = await db()`SELECT stage FROM deal WHERE id = ${deal.id}`;
  assert.equal(after3.stage, "new");
});

it("a Lost deal cancels its unpaid quotation, unless money is on its way", async () => {
  const { token, staff, classId } = await sent(2);
  const q = (await quotationByToken(token))!;
  const [reason] =
    await db()`SELECT id FROM lost_reason WHERE is_active LIMIT 1`;
  const lost = () =>
    moveDealStage(
      q.dealId,
      { toStage: "lost", lostReasonId: reason.id },
      staff,
    );
  const stage = async () =>
    (await db()`SELECT stage FROM deal WHERE id = ${q.dealId}`)[0].stage;

  await db()`UPDATE company_quotation SET status = 'slip_received' WHERE id = ${q.id}`;
  assert.equal((await lost()).kind, "quotation_busy");
  assert.equal(await stage(), "new");

  await db()`UPDATE company_quotation SET status = 'sent' WHERE id = ${q.id}`;
  assert.equal((await lost()).kind, "ok");
  assert.equal(await stage(), "lost");
  assert.equal((await quotationByToken(token))!.status, "void");
  assert.equal((await seats(classId)).length, 0);
  const [open] = await db()`
    SELECT count(*)::int AS n FROM task
    WHERE deal_id = ${q.dealId} AND done_at IS NULL
      AND source_key LIKE 'quotation-follow-up:%'`;
  assert.equal(open.n, 0);
});

it("a super admin may cancel a quotation, but not change its pax", async () => {
  const { token } = await sent(2);
  const q = (await quotationByToken(token))!;
  const boss = await newUser("super_admin");
  const input = { id: q.id, version: q.version };
  assert.equal((await changePax({ ...input, pax: 3 }, boss)).ok, false);
  assert.ok((await cancelQuotation(input, boss)).ok);
  assert.equal((await quotationByToken(token))!.status, "void");
});

it("a cancelled class or Lost deal stops sending, paying and Mark paid", async () => {
  for (const stop of ["class", "deal"] as const) {
    const { token, staff, b, mail, classId, t } = await sent(2);
    await saveAttendees(token, people(t, 2));
    const q = (await quotationByToken(token))!;
    if (stop === "class")
      await db()`UPDATE class SET status = 'cancelled', cancelled_reason = 'test' WHERE id = ${classId}`;
    else
      await db()`
        UPDATE deal SET stage = 'lost', lost_at = now(),
          lost_reason_id = (SELECT id FROM lost_reason LIMIT 1)
        WHERE id = ${q.dealId}`;
    const before = mail.sent.length;
    for (const preview of [true, false])
      assert.equal(
        (
          await sendQuotation(
            {
              id: q.id,
              version: q.version,
              unitPrice: "3280.00",
              product: "Full Stack 360",
              preview,
            },
            staff,
            { bukku: b.bukku, env, fetchImpl: mail.fetchImpl },
          )
        ).ok,
        false,
      );
    assert.equal(mail.sent.length, before);
    const paid = await markPaid(
      { id: q.id, version: q.version, paidOn: "2026-12-01" },
      staff,
    );
    assert.equal(paid.ok, false);
    const online = await payOnline(token, {
      checkout: async () => assert.fail("no checkout"),
      env,
    });
    assert.equal(online.ok, false);
    const slip = await uploadSlip(token, new Uint8Array([1]), async () =>
      assert.fail("no upload"),
    );
    assert.equal(slip.ok, false);
    assert.equal((await seats(classId)).length, 0);
  }
});

it("a moved class is flagged, and a quoted deal keeps its class", async () => {
  const { token, staff, classId } = await sent(1, "3480.00");
  const q = (await quotationByToken(token))!;
  assert.equal(q.movedFrom, null);
  await db()`UPDATE class SET start_date = start_date + 7, end_date = end_date + 7 WHERE id = ${classId}`;
  assert.equal((await quotationByToken(token))!.movedFrom, q.startDate);
  const other = await newClass({ priceMyr: "3480", capacity: 20 });
  const [d] = await db()`SELECT version FROM deal WHERE id = ${q.dealId}`;
  const r = await updateDeal(
    q.dealId,
    { classId: other },
    d.version as number,
    staff,
  );
  assert.equal(r.kind, "invalid");
});

it("a full class at Mark paid is worded for staff", async () => {
  const { token, staff, t, classId } = await sent(2);
  await saveAttendees(token, people(t, 2));
  await db()`UPDATE class SET capacity = 1 WHERE id = ${classId}`;
  const q = (await quotationByToken(token))!;
  const r = await markPaid(
    { id: q.id, version: q.version, paidOn: "2026-12-01" },
    staff,
  );
  assert.ok(
    !r.ok && r.message.startsWith("The class is full, so"),
    JSON.stringify(r),
  );
});

it("a super admin previews once at the set price, and can't send", async () => {
  const { r } = await ask(1);
  assert.ok(r.ok);
  const boss = await newUser("super_admin");
  const b = fakeBukku();
  const mail = fakeResend();
  const deps = { bukku: b.bukku, env, fetchImpl: mail.fetchImpl };
  const q = (await quotationByToken(r.token))!;
  const press = (over: { version?: number; preview?: boolean } = {}) =>
    sendQuotation(
      {
        id: q.id,
        version: q.version,
        unitPrice: "1.00",
        product: "Full Stack 360",
        copyTo: "elsewhere@lead.test",
        preview: true,
        ...over,
      },
      boss,
      deps,
    );
  // Two presses at once make one document.
  const both = await Promise.all([press(), press()]);
  assert.equal(both.filter((x) => x.ok).length, 1);
  const now = (await quotationByToken(r.token))!;
  assert.deepEqual(
    [now.status, now.preview?.unit, now.copyTo, b.posted.length],
    ["requested", q.unit, q.copyTo, 1],
  );
  // Again, on a fresh screen: the same one.
  const again = await press({ version: now.version });
  assert.equal(again.ok && again.number, now.preview?.number);
  assert.equal(
    (await press({ version: now.version, preview: false })).ok,
    false,
  );
  assert.equal(b.posted.length, 1);
  assert.equal(mail.sent.length, 0);
  assert.equal(await canSendQuotation(boss), false);
});
