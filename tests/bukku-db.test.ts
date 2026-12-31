// The Bukku sender (lib/payments/bukku.ts) against a local fake Bukku server:
// nothing here can reach the real service. Each DB test rolls back.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import {
  bukkuConfig,
  bukkuStates,
  contactCodeOf,
  nricOf,
  runBukku,
  type BukkuEnv,
} from "../lib/payments/bukku.ts";
import { closeDb, db, rollbackAfter } from "../lib/sql.ts";

after(closeDb);

let txStart = new Date(Date.now() - 5000).toISOString();

const it = (name: string, fn: () => Promise<void>) =>
  test(name, { skip: !process.env.DATABASE_URL && "no DATABASE_URL" }, () =>
    rollbackAfter(async () => {
      // now() is the transaction start, so rows made inside this test are never older than this
      const [{ t }] = await db()`select now() as t`;
      txStart = new Date(t as Date).toISOString();
      await fn();
    }),
  );

type Seen = {
  method: string;
  url: string;
  headers: IncomingMessage["headers"];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
};

// A fake Bukku. `script` can answer specific calls; the default accepts.
async function fake(
  script?: (
    s: Seen,
    n: number,
  ) => { status: number; body: unknown } | "hang" | undefined,
) {
  const seen: Seen[] = [];
  let contactSeq = 100;
  let invoiceSeq = 500;
  const srv = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const s: Seen = {
        method: req.method ?? "",
        url: req.url ?? "",
        headers: req.headers,
        body: raw ? JSON.parse(raw) : null,
      };
      seen.push(s);
      const custom = script?.(s, seen.length);
      if (custom === "hang") {
        req.socket.destroy();
        return;
      }
      let r = custom;
      if (!r) {
        if (s.method === "POST" && s.url === "/contacts")
          r = { status: 201, body: { contact: { id: ++contactSeq } } };
        else if (s.method === "POST" && s.url === "/sales/invoices")
          r = {
            status: 200,
            body: {
              transaction: {
                id: ++invoiceSeq,
                number2: s.body.number2,
                number: `IV-${invoiceSeq}`,
                short_link: `https://sub.bukku.my/v/${invoiceSeq}`,
              },
            },
          };
        else if (s.method === "GET")
          r = { status: 200, body: { transactions: [] } };
        else r = { status: 404, body: {} };
      }
      res.writeHead(r.status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(r.body));
    });
  });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  return { seen, base, close: () => srv.close() };
}

const env = (base: string): BukkuEnv => ({
  BUKKU_API_BASE: base,
  BUKKU_TOKEN: "tok",
  BUKKU_SUBDOMAIN: "sub",
  BUKKU_SINCE: txStart,
  BUKKU_INCOME_ACCOUNT_ID: "11",
  BUKKU_TAX_CODE_ID: "22",
  BUKKU_TERM_ID: "33",
});

test("off unless token, subdomain, start time and the three ids are set", () => {
  const e = env("http://x.invalid");
  assert.ok(bukkuConfig(e));
  for (const k of Object.keys(e).filter((k) => k !== "BUKKU_API_BASE"))
    assert.equal(bukkuConfig({ ...e, [k]: undefined }), null, k);
  assert.equal(bukkuConfig({ ...e, BUKKU_TAX_CODE_ID: "abc" }), null);
  assert.equal(bukkuConfig({ ...e, BUKKU_SINCE: "nope" }), null);
});

test("the production address is refused unless BUKKU_PRODUCTION_OK=yes", () => {
  const e = { ...env("https://api.bukku.my") };
  assert.equal(bukkuConfig(e), null);
  assert.ok(bukkuConfig({ ...e, BUKKU_PRODUCTION_OK: "yes" }));
  // The default is staging.
  assert.equal(
    bukkuConfig({ ...e, BUKKU_API_BASE: undefined })?.base,
    "https://api.staging.bukku.dev",
  );
});

test("contact code fits Bukku's rule; only a real NRIC passes", () => {
  const code = contactCodeOf("0721a0c8-1111-2222-3333-444455556666");
  assert.match(code, /^[A-Z0-9_-]{1,15}$/);
  assert.equal(code, "CRM-0721A0C8111");
  assert.equal(nricOf("900101-14-5678"), "900101145678");
  assert.equal(nricOf("900101145678"), "900101145678");
  assert.equal(nricOf("A1234567"), null);
  assert.equal(nricOf(""), null);
  assert.equal(nricOf(null), null);
});

async function payment(
  opts: {
    ic?: string | null;
    notes?: string | null;
    method?: string;
    classCode?: string;
    personId?: string;
    name?: string;
  } = {},
) {
  const sql = db();
  const per = opts.personId
    ? { id: opts.personId }
    : (
        await sql`
          INSERT INTO person (full_name, email, ic_number)
          VALUES (${opts.name ?? "Bukku Test"}, ${"bk" + Math.random().toString(36).slice(2, 10) + "@test.invalid"},
                  ${opts.ic === undefined ? "900101-14-5678" : opts.ic})
          RETURNING id`
      )[0];
  const [course] = await sql`SELECT id FROM course LIMIT 1`;
  const [cls] = await sql`
    INSERT INTO class (course_id, code, start_date, end_date, language, mode, online_url, capacity)
    VALUES (${course.id}, ${opts.classCode ?? "BK-" + Math.random().toString(36).slice(2, 8)},
            '2027-01-10', '2027-01-10', 'en', 'online', 'https://x.invalid', 20)
    RETURNING id`;
  const [en] = await sql`
    INSERT INTO enrolment (person_id, class_id, status) VALUES (${per.id}, ${cls.id}, 'confirmed')
    RETURNING id`;
  const [pay] = await sql`
    INSERT INTO payment (enrolment_id, method, status, amount_myr, notes, paid_at, reference_no, proof_file_key,
                         stripe_payment_intent_id)
    VALUES (${en.id}, ${opts.method ?? "stripe_card"}, 'succeeded', 780, ${opts.notes ?? null}, now(),
            'REF1', ${"proof/" + Math.random().toString(36).slice(2)},
            ${"pi_test_" + Math.random().toString(36).slice(2)})
    RETURNING id`;
  return { paymentId: pay.id as string, personId: per.id as string };
}

it("a paid sign-up makes one contact and one billed invoice with the settings' ids, once", async () => {
  const srv = await fake();
  try {
    const { paymentId } = await payment();
    const a = await runBukku(env(srv.base));
    assert.equal(a.sent, 1);
    const contact = srv.seen.find((s) => s.url === "/contacts")!;
    assert.equal(contact.headers.authorization, "Bearer tok");
    assert.equal(contact.headers["company-subdomain"], "sub");
    assert.equal(contact.body.entity_type, "MALAYSIAN_INDIVIDUAL");
    assert.equal(contact.body.reg_no_type, "NRIC");
    assert.equal(contact.body.reg_no, "900101145678");
    assert.deepEqual(contact.body.types, ["customer"]);
    const inv = srv.seen.find((s) => s.url === "/sales/invoices")!;
    assert.equal(inv.body.payment_mode, "credit");
    assert.equal(inv.body.number2, paymentId);
    assert.equal(inv.body.tax_mode, "inclusive");
    assert.equal(inv.body.currency_code, "MYR");
    assert.equal(inv.body.exchange_rate, 1);
    assert.equal(inv.body.status, "ready");
    assert.equal(inv.body.form_items[0].account_id, 11);
    assert.equal(inv.body.form_items[0].tax_code_id, 22);
    assert.equal(inv.body.form_items[0].unit_price, 780);
    // No payment is recorded and nothing is emailed.
    assert.equal(inv.body.deposit_items, undefined);
    assert.equal(inv.body.email, undefined);
    assert.equal(contact.body.receive_invoice_reminder, false);
    assert.equal(contact.body.receive_monthly_statement, false);
    assert.equal(inv.body.term_items.length, 1);
    assert.equal(inv.body.term_items[0].term_id, 33);
    assert.equal(inv.body.term_items[0].payment_due, "100%");
    assert.match(inv.body.remarks, /^ALREADY PAID by card on \d{4}-/);
    assert.match(inv.body.remarks, /Stripe reference: pi_test_/);
    assert.ok(inv.body.form_items[0].description.includes(inv.body.remarks));
    assert.equal(inv.body.myinvois_action, "NORMAL");
    const n = srv.seen.length;
    const b = await runBukku(env(srv.base));
    assert.equal(b.sent, 0);
    assert.equal(srv.seen.length, n); // nothing more sent
  } finally {
    srv.close();
  }
});

it("a company that paid is billed as a company, with its TIN, and submitted when a code is set", async () => {
  const srv = await fake();
  try {
    const { paymentId } = await payment({ ic: null });
    await db()`
      INSERT INTO enrolment_billing (enrolment_id, company_name, registration_no,
        tin, street, postcode, city, state, billing_email)
      SELECT enrolment_id, 'Acme Sdn Bhd', '202001012345', 'C2584563200',
             '1 Jalan Test', '50000', 'Kuala Lumpur', 'Selangor', 'f@acme.invalid'
      FROM payment WHERE id = ${paymentId}`;
    const r = await runBukku({
      ...env(srv.base),
      BUKKU_CLASSIFICATION_CODE: "022",
    });
    assert.equal(r.sent, 1);
    const contact = srv.seen.find((s) => s.url === "/contacts")!;
    assert.equal(contact.body.entity_type, "MALAYSIAN_COMPANY");
    assert.equal(contact.body.legal_name, "Acme Sdn Bhd");
    assert.equal(contact.body.reg_no_type, "BRN");
    assert.equal(contact.body.tax_id_no, "C2584563200");
    assert.equal(contact.body.contact_code, "TC2584563200");
    assert.equal(contact.body.receive_invoice_reminder, false);
    assert.equal(contact.body.addresses[0].postcode, "50000");
    const inv = srv.seen.find((s) => s.url === "/sales/invoices")!;
    assert.equal(inv.body.myinvois_action, "VALIDATE");
    assert.equal(inv.body.form_items[0].classification_code, "022");
  } finally {
    srv.close();
  }
});

it("a person's second payment reuses the Bukku contact", async () => {
  const srv = await fake();
  try {
    const first = await payment();
    await runBukku(env(srv.base));
    await payment({ personId: first.personId });
    await runBukku(env(srv.base));
    assert.equal(srv.seen.filter((s) => s.url === "/contacts").length, 1);
    assert.equal(srv.seen.filter((s) => s.url === "/sales/invoices").length, 2);
  } finally {
    srv.close();
  }
});

it("no IC number, or one that is not an NRIC: an invoice in their name, never submitted", async () => {
  const srv = await fake();
  try {
    await payment({ ic: null, method: "stripe_fpx" });
    await payment({ ic: "A1234567" });
    const r = await runBukku({
      ...env(srv.base),
      BUKKU_CLASSIFICATION_CODE: "010",
    });
    assert.equal(r.sent, 2);
    for (const c of srv.seen.filter((s) => s.url === "/contacts")) {
      assert.equal(c.body.legal_name, "Bukku Test");
      assert.equal(c.body.reg_no, undefined);
      assert.equal(c.body.reg_no_type, undefined);
    }
    const inv = srv.seen.filter((s) => s.url === "/sales/invoices");
    for (const i of inv) assert.equal(i.body.myinvois_action, "NORMAL");
    assert.ok(inv.some((i) => /ALREADY PAID by FPX/.test(i.body.remarks)));
  } finally {
    srv.close();
  }
});

it("AI365's money is never invoiced from these books, even if its note is gone", async () => {
  const srv = await fake();
  try {
    // As the import leaves a row: the charge id as the session id, and the note.
    const a = await payment({
      notes: "AI365 charge ch_a. Order 1, 1 ticket(s). ",
    });
    const b = await payment({ notes: "Matched by hand" });
    await db()`UPDATE payment SET stripe_checkout_session_id = ${"ch_" + crypto.randomUUID()} WHERE id = ${b.paymentId}`;
    const c = await payment();
    await db()`UPDATE payment SET stripe_checkout_session_id = ${"cs_" + crypto.randomUUID()} WHERE id = ${c.paymentId}`;
    for (const only of [a.paymentId, b.paymentId])
      await runBukku({ ...env(srv.base), BUKKU_ONLY_PAYMENT_ID: only });
    assert.equal(srv.seen.length, 0);
    assert.equal((await runBukku(env(srv.base))).sent, 1);
    const inv = srv.seen.filter((s) => s.url === "/sales/invoices");
    assert.equal(inv[0].body.number2, c.paymentId);
  } finally {
    srv.close();
  }
});

it("finance can invoice one chosen payment from before the start, and no other", async () => {
  const srv = await fake();
  try {
    const chosen = await payment();
    const other = await payment();
    const bank = await payment({ method: "bank_transfer" });
    const later = {
      ...env(srv.base),
      BUKKU_SINCE: new Date(Date.now() + 60_000).toISOString(),
    };
    const pick = (id: string) => runBukku(later, undefined, { paymentId: id });
    assert.equal((await pick(chosen.paymentId)).sent, 1);
    assert.equal((await pick(chosen.paymentId)).sent, 0);
    assert.equal((await pick(bank.paymentId)).sent, 0);
    const inv = srv.seen.filter((s) => s.url === "/sales/invoices");
    assert.equal(inv.length, 1);
    assert.equal(inv[0].body.number2, chosen.paymentId);
    const rows =
      await db()`SELECT 1 FROM payment_bukku WHERE payment_id = ${other.paymentId}`;
    assert.equal(rows.length, 0);
  } finally {
    srv.close();
  }
});

it("starts from when the money was paid, not when the CRM recorded it", async () => {
  const srv = await fake();
  try {
    const { paymentId } = await payment();
    await db()`UPDATE payment SET paid_at = now() - interval '2 days' WHERE id = ${paymentId}`;
    const r = await runBukku(env(srv.base));
    assert.equal(r.sent + r.held + r.failed, 0);
  } finally {
    srv.close();
  }
});

it("SalesProcess copies, test classes, bank payments and old payments are never sent", async () => {
  const srv = await fake();
  try {
    await payment({ notes: "SalesProcess charge ch_1" });
    await payment({ classCode: "TEST-X-2026-12" });
    await payment({ method: "bank_transfer" });
    const r = await runBukku({
      ...env(srv.base),
      BUKKU_SINCE: new Date(Date.now() + 60_000).toISOString(),
    });
    assert.equal(r.sent + r.held + r.failed, 0);
    const r2 = await runBukku(env(srv.base));
    assert.equal(r2.sent + r2.held + r2.failed, 0);
    assert.equal(srv.seen.length, 0);
  } finally {
    srv.close();
  }
});

it("a refused invoice is retried up to 3 times, then left for a person", async () => {
  const srv = await fake((s) =>
    s.url === "/sales/invoices" && s.method === "POST"
      ? { status: 400, body: { error: "x" } }
      : undefined,
  );
  try {
    const { paymentId } = await payment();
    for (let i = 0; i < 3; i++)
      assert.equal((await runBukku(env(srv.base))).failed, 1);
    assert.equal((await runBukku(env(srv.base))).failed, 0);
    const [row] =
      await db()`SELECT status, attempts FROM payment_bukku WHERE payment_id = ${paymentId}`;
    assert.equal(row.status, "failed");
    assert.equal(row.attempts, 3);
  } finally {
    srv.close();
  }
});

it("no answer to the invoice: the next run searches for the CRM payment id before sending again", async () => {
  let hung = false;
  const srv = await fake((s) => {
    if (s.url === "/sales/invoices" && s.method === "POST" && !hung) {
      hung = true;
      return "hang";
    }
    return undefined;
  });
  try {
    const { paymentId } = await payment();
    const a = await runBukku(env(srv.base));
    assert.equal(a.unknown, 1);
    // Make the row old enough to be looked at again.
    await db()`UPDATE payment_bukku SET updated_at = now() - interval '11 minutes' WHERE payment_id = ${paymentId}`;
    const b = await runBukku(env(srv.base));
    assert.equal(b.sent, 1);
    const search = srv.seen.find((s) => s.method === "GET")!;
    assert.ok(search.url.includes(paymentId));
    assert.equal(
      srv.seen.filter((s) => s.url === "/sales/invoices" && s.method === "POST")
        .length,
      2,
    );
  } finally {
    srv.close();
  }
});

it("no answer, but the invoice was in fact made: it is found, not made twice", async () => {
  let hung = false;
  let pid = "";
  const srv = await fake((s) => {
    if (s.url === "/sales/invoices" && s.method === "POST" && !hung) {
      hung = true;
      pid = s.body.number2;
      return "hang";
    }
    if (s.method === "GET")
      return {
        status: 200,
        body: { transactions: [{ id: 777, number2: pid }] },
      };
    return undefined;
  });
  try {
    const { paymentId } = await payment();
    await runBukku(env(srv.base));
    await db()`UPDATE payment_bukku SET updated_at = now() - interval '11 minutes' WHERE payment_id = ${paymentId}`;
    const b = await runBukku(env(srv.base));
    assert.equal(b.sent, 1);
    assert.equal(
      srv.seen.filter((s) => s.url === "/sales/invoices" && s.method === "POST")
        .length,
      1,
    );
    const [row] =
      await db()`SELECT bukku_invoice_id FROM payment_bukku WHERE payment_id = ${paymentId}`;
    assert.equal(row.bukku_invoice_id, 777);
  } finally {
    srv.close();
  }
});

it("a contact Bukku refuses (for example a code that exists) holds the payment", async () => {
  const srv = await fake((s) =>
    s.url === "/contacts"
      ? { status: 400, body: { error: "exists" } }
      : undefined,
  );
  try {
    const { paymentId } = await payment();
    const r = await runBukku(env(srv.base));
    assert.equal(r.held, 1);
    const [row] =
      await db()`SELECT status, held_reason FROM payment_bukku WHERE payment_id = ${paymentId}`;
    assert.equal(row.status, "held");
    assert.equal(row.held_reason, "contact_refused_400");
    assert.equal(srv.seen.filter((s) => s.url === "/sales/invoices").length, 0);
  } finally {
    srv.close();
  }
});

it("with BUKKU_ONLY_PAYMENT_ID only that one payment is sent", async () => {
  const srv = await fake();
  try {
    const a = await payment();
    const b = await payment();
    const r = await runBukku({
      ...env(srv.base),
      BUKKU_ONLY_PAYMENT_ID: b.paymentId,
    });
    assert.equal(r.sent, 1);
    const inv = srv.seen.filter((s) => s.url === "/sales/invoices");
    assert.equal(inv.length, 1);
    assert.equal(inv[0].body.number2, b.paymentId);
    const rows =
      await db()`SELECT 1 FROM payment_bukku WHERE payment_id = ${a.paymentId}`;
    assert.equal(rows.length, 0);
    // A value that is not an id sends nothing at all.
    const n = srv.seen.length;
    await runBukku({ ...env(srv.base), BUKKU_ONLY_PAYMENT_ID: "all" });
    assert.equal(srv.seen.length, n);
  } finally {
    srv.close();
  }
});

const refuseHeld = (s: Seen) =>
  s.url === "/contacts" && s.body.legal_name === "Held Buyer"
    ? { status: 400, body: {} }
    : undefined;

it("the invoice's number and link, or why it is held, are there for staff", async () => {
  const srv = await fake(refuseHeld);
  try {
    const made = await payment();
    const held = await payment({ name: "Held Buyer" });
    const skipped = await payment({ notes: "SalesProcess charge sp:1" });
    await runBukku(env(srv.base));
    const states = (await bukkuStates([
      made.paymentId,
      held.paymentId,
      skipped.paymentId,
    ]))!;
    assert.deepEqual(states.get(made.paymentId), {
      status: "sent",
      number: "IV-501",
      link: "https://sub.bukku.my/v/501",
      reason: null,
    });
    assert.equal(states.get(held.paymentId)?.reason, "contact_refused_400");
    assert.equal(states.has(skipped.paymentId), false);
  } finally {
    srv.close();
  }
});

it("held payments never crowd out newer ones", async () => {
  const srv = await fake(refuseHeld);
  try {
    for (let i = 0; i < 20; i++) await payment({ name: "Held Buyer" });
    assert.equal((await runBukku(env(srv.base))).held, 20);
    await payment();
    assert.equal((await runBukku(env(srv.base))).sent, 1);
  } finally {
    srv.close();
  }
});
