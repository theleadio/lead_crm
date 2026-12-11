import assert from "node:assert/strict";
import { test } from "node:test";
import {
  SESSION_ID,
  confirmSessionId,
  eventFromSession,
  listSessions,
} from "../lib/sales/payments/stripe-reconcile.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

test("a synthetic event carries the session and its own id", () => {
  const e = eventFromSession({ id: "cs_live_abc1234567", created: 1760000000 });
  assert.equal(e.id, "reconcile:cs_live_abc1234567");
  assert.equal(e.type, "checkout.session.completed");
  assert.equal(e.created, 1760000000);
  assert.equal(e.data.object.id, "cs_live_abc1234567");
});

test("only Stripe-shaped session ids are looked up", () => {
  assert.ok(SESSION_ID.test("cs_live_a1B2c3D4e5F6"));
  assert.ok(SESSION_ID.test("cs_test_a1B2c3D4e5F6"));
  assert.ok(!SESSION_ID.test("{CHECKOUT_SESSION_ID}"));
  assert.ok(!SESSION_ID.test("cs_live_../etc"));
  assert.ok(!SESSION_ID.test("pi_123456789012"));
});

test("an unpaid session is pending and records nothing", async () => {
  const f = (async () =>
    json({
      id: "cs_live_a1B2c3D4e5F6",
      payment_status: "unpaid",
    })) as typeof fetch;
  assert.deepEqual(await confirmSessionId("cs_live_a1B2c3D4e5F6", "sk", f), {
    status: "pending",
  });
});

test("a bad id never reaches Stripe; an unknown session is unknown", async () => {
  let calls = 0;
  const f = (async () => {
    calls++;
    return json({ error: {} }, 404);
  }) as typeof fetch;
  assert.deepEqual(await confirmSessionId("nope", "sk", f), {
    status: "unknown",
  });
  assert.equal(calls, 0);
  assert.deepEqual(await confirmSessionId("cs_live_a1B2c3D4e5F6", "sk", f), {
    status: "unknown",
  });
  assert.equal(calls, 1);
});

test("the session list is paged until Stripe says no more", async () => {
  const urls: string[] = [];
  const f = (async (u: URL | string) => {
    urls.push(String(u));
    return String(u).includes("starting_after=cs_2")
      ? json({ data: [{ id: "cs_3" }], has_more: false })
      : json({ data: [{ id: "cs_1" }, { id: "cs_2" }], has_more: true });
  }) as typeof fetch;
  const all = await listSessions("sk", 1000, f);
  assert.deepEqual(
    all.map((s) => s.id),
    ["cs_1", "cs_2", "cs_3"],
  );
  assert.equal(urls.length, 2);
  assert.match(urls[0], /created%5Bgte%5D=1000/);
});

test("a failed list is an error, not an empty list", async () => {
  const f = (async () => json({}, 401)) as typeof fetch;
  await assert.rejects(listSessions("sk", 1000, f), /401/);
});
