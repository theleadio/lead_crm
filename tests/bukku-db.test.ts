// Payments to Bukku (lib/payments/bukku.ts): off without settings, each payment
// sent once, SalesProcess copies and TEST classes never sent. Nothing here
// touches a real address: the sender is a fake. DB tests roll back.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import {
  buildPayload,
  bukkuConfig,
  runBukku,
  type SendFetch,
} from "../lib/payments/bukku.ts";
import { closeDb, db, rollbackAfter } from "../lib/sql.ts";

after(closeDb);

const it = (name: string, fn: () => Promise<void>) =>
  test(name, { skip: !process.env.DATABASE_URL && "no DATABASE_URL" }, () =>
    rollbackAfter(fn),
  );

const ENV = {
  BUKKU_WEBHOOK_URL: "https://hooks.invalid/x",
  BUKKU_WEBHOOK_SECRET: "s3cret",
  // Just before this test run, so payments already in the test database are old.
  BUKKU_SINCE: new Date(Date.now() - 5000).toISOString(),
  BUKKU_LOCATION_ID: "loc",
};

test("off unless address, secret and start time are all set", () => {
  assert.equal(bukkuConfig({}), null);
  assert.equal(bukkuConfig({ ...ENV, BUKKU_SINCE: undefined }), null);
  assert.equal(bukkuConfig({ ...ENV, BUKKU_WEBHOOK_URL: " " }), null);
  assert.equal(bukkuConfig({ ...ENV, BUKKU_SINCE: "not a date" }), null);
  assert.equal(bukkuConfig({ ...ENV, BUKKU_FIELD_MAP: "{broken" }), null);
  assert.ok(bukkuConfig(ENV));
});

test("the field map renames sent fields without code", () => {
  const cfg = bukkuConfig({
    ...ENV,
    BUKKU_FIELD_MAP: '{"total":"amount","secret":"key"}',
  })!;
  const body = buildPayload(cfg, {
    id: "p1",
    amountMyr: "780.00",
    email: "a@b.invalid",
    name: "A",
  });
  assert.equal(body.amount, 780);
  assert.equal(body.key, "s3cret");
  assert.equal(body.transactionId, "p1");
  assert.equal(body.total, undefined);
});

test("without settings nothing is sent", async () => {
  let n = 0;
  const r = await runBukku({}, async () => {
    n++;
    return { status: 200 };
  });
  assert.deepEqual(r, { enabled: false, sent: 0, failed: 0, stuck: 0 });
  assert.equal(n, 0);
});

async function payment(opts: {
  classCode?: string;
  notes?: string | null;
  method?: string;
  createdAt?: string;
  status?: string;
}) {
  const sql = db();
  const [per] = await sql`
    INSERT INTO person (full_name, email)
    VALUES ('Bukku Test', ${"bk" + Math.random().toString(36).slice(2, 10) + "@test.invalid"})
    RETURNING id`;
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
    INSERT INTO payment (enrolment_id, method, status, amount_myr, notes, created_at, paid_at, reference_no, proof_file_key)
    VALUES (${en.id}, ${opts.method ?? "stripe_card"}, ${opts.status ?? "succeeded"}, 780,
            ${opts.notes ?? null}, ${opts.createdAt ?? new Date().toISOString()}, now(), 'REF1', ${"proof/" + Math.random().toString(36).slice(2)})
    RETURNING id`;
  return pay.id as string;
}

it("a payment is sent once, then never again", async () => {
  const id = await payment({});
  const seen: string[] = [];
  const f: SendFetch = async (_u, init) => {
    seen.push(init.body);
    return { status: 200 };
  };
  const a = await runBukku(ENV, f);
  assert.equal(a.sent, 1);
  const b = await runBukku(ENV, f);
  assert.equal(b.sent, 0);
  assert.equal(seen.length, 1);
  assert.ok(seen[0].includes(id));
  const [row] =
    await db()`SELECT status FROM payment_bukku WHERE payment_id = ${id}`;
  assert.equal(row.status, "sent");
});

it("SalesProcess copies, old, test-class, non-card and unpaid payments are never sent", async () => {
  await payment({ notes: "SalesProcess charge ch_1" });
  await payment({ createdAt: "2020-01-01T00:00:00Z" });
  await payment({ classCode: "TEST-X-2026-12" });
  await payment({ method: "bank_transfer" });
  await payment({ status: "pending" });
  let n = 0;
  const r = await runBukku(ENV, async () => {
    n++;
    return { status: 200 };
  });
  assert.equal(r.sent, 0);
  assert.equal(n, 0);
});

it("a refused send is retried up to 3 times; an unknown outcome is never resent", async () => {
  const id = await payment({});
  const bad: SendFetch = async () => ({ status: 500 });
  assert.equal((await runBukku(ENV, bad)).failed, 1);
  assert.equal((await runBukku(ENV, bad)).failed, 1);
  assert.equal((await runBukku(ENV, bad)).failed, 1);
  assert.equal((await runBukku(ENV, bad)).failed, 0); // 3 attempts used
  const [row] =
    await db()`SELECT attempts FROM payment_bukku WHERE payment_id = ${id}`;
  assert.equal(row.attempts, 3);

  const id2 = await payment({});
  await db()`UPDATE payment_bukku SET status = 'sent' WHERE payment_id = ${id}`;
  const boom: SendFetch = async () => {
    throw new Error("network");
  };
  assert.equal((await runBukku(ENV, boom)).stuck, 1);
  let n = 0;
  await runBukku(ENV, async () => {
    n++;
    return { status: 200 };
  });
  assert.equal(n, 0);
  const [r2] =
    await db()`SELECT status FROM payment_bukku WHERE payment_id = ${id2}`;
  assert.equal(r2.status, "sending");
});
