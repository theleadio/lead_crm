// The Stripe Checkout port (§8.3 step 4, lib/payments/checkout.ts). No
// network: every test passes its own fetch. What is asserted here is the
// handshake Shawn's webhook depends on — the three metadata names above all —
// plus the money conversion, the expiry window and what reaches a log line.
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import {
  appBase,
  checkoutConfigured,
  embeddedMode,
  idempotencyKey,
  publishableKey,
  senFromMyr,
  sessionBody,
  paxMetadata,
  paxIdsFrom,
  createCheckoutSession,
  type CheckoutInput,
} from "../lib/payments/checkout.ts";

const HOUR = 60 * 60 * 1000;

// One fixed moment per run: the idempotency key hashes the expiry, so a clock
// tick between two calls must not change it (the flaky key test).
const NOW = Date.now();
const input = (over: Partial<CheckoutInput> = {}): CheckoutInput => ({
  dealId: "d-1",
  enrolmentId: "e-1",
  classId: "c-1",
  amountMyr: "3200.00",
  productName: "AI Agentic Automation (AIA-2610-EN)",
  expiresAt: new Date(NOW + 23 * HOUR),
  successUrl:
    "https://lead.test/register/thank-you?session_id={CHECKOUT_SESSION_ID}",
  cancelUrl: "https://lead.test/register/AIA-2610-EN",
  ...over,
});

// A fake Stripe. Records the one call it is given and answers like the API.
function fakeStripe(answer: { status?: number; body?: unknown } = {}): {
  fetch: typeof fetch;
  calls: { url: string; init: RequestInit }[];
} {
  const calls: { url: string; init: RequestInit }[] = [];
  const f = (async (url: string | URL | Request, init: RequestInit = {}) => {
    calls.push({ url: String(url), init });
    return new Response(
      JSON.stringify(
        answer.body ?? { id: "cs_test_1", url: "https://pay.test/s" },
      ),
      {
        status: answer.status ?? 200,
        headers: { "content-type": "application/json" },
      },
    );
  }) as unknown as typeof fetch;
  return { fetch: f, calls };
}

const fields = (init: RequestInit) =>
  new URLSearchParams(String(init.body as URLSearchParams));

test("MYR is converted to integer sen without touching a float", () => {
  assert.equal(senFromMyr("3200.00"), 320000);
  assert.equal(senFromMyr("3200.05"), 320005);
  assert.equal(senFromMyr("3200.5"), 320050);
  assert.equal(senFromMyr("3200"), 320000);
  assert.equal(senFromMyr(" 99.99 "), 9999);
  // Not an amount, or nothing to charge: the caller refuses the booking
  // rather than charging a guess.
  assert.equal(senFromMyr("0.00"), null);
  assert.equal(senFromMyr("-5.00"), null);
  assert.equal(senFromMyr("3,200.00"), null);
  assert.equal(senFromMyr("abc"), null);
  assert.equal(senFromMyr(""), null);
});

test("the session carries the three metadata names the webhook reads", () => {
  const body = fields({ body: sessionBody(input(), 320000) });
  assert.equal(body.get("metadata[deal_id]"), "d-1");
  assert.equal(body.get("metadata[enrolment_id]"), "e-1");
  assert.equal(body.get("metadata[class_id]"), "c-1");
  // The enrolment again, where Stripe's own dashboard shows it.
  assert.equal(body.get("client_reference_id"), "e-1");
});

test("the amount and currency are the class's, in MYR", () => {
  const body = fields({ body: sessionBody(input(), 320000) });
  assert.equal(body.get("line_items[0][price_data][currency]"), "myr");
  assert.equal(body.get("line_items[0][price_data][unit_amount]"), "320000");
  assert.equal(body.get("line_items[0][quantity]"), "1");
  assert.equal(body.get("mode"), "payment");
});

test("the expiry is the reservation's hold, in seconds", () => {
  const expiresAt = new Date(Date.now() + 23 * HOUR);
  const body = fields({ body: sessionBody(input({ expiresAt }), 320000) });
  assert.equal(
    Number(body.get("expires_at")),
    Math.floor(expiresAt.getTime() / 1000),
  );
});

test("a hold beyond Stripe's 24 hours is clamped, and the clamp is logged", () => {
  const warn = mock.method(console, "warn", () => {});
  const body = fields({
    body: sessionBody(
      input({ expiresAt: new Date(Date.now() + 48 * HOUR) }),
      1,
    ),
  });
  const seconds = Number(body.get("expires_at"));
  assert.ok(seconds <= Math.floor((Date.now() + 24 * HOUR) / 1000));
  assert.ok(seconds > Math.floor((Date.now() + 23 * HOUR) / 1000));
  assert.equal(warn.mock.callCount(), 1);
  warn.mock.restore();
});

test("a hold inside half an hour is raised to Stripe's minimum", () => {
  const warn = mock.method(console, "warn", () => {});
  const body = fields({
    body: sessionBody(input({ expiresAt: new Date(Date.now() + 60_000) }), 1),
  });
  assert.ok(
    Number(body.get("expires_at")) >=
      Math.floor((Date.now() + 29 * 60_000) / 1000),
  );
  warn.mock.restore();
});

test("one idempotency key per reservation, not per submission", async () => {
  const stripe = fakeStripe();
  const port = createCheckoutSession(
    { STRIPE_SECRET_KEY: "sk_test_x" },
    stripe.fetch,
  );
  await port(input());
  await port(input());
  const keys = stripe.calls.map(
    (c) => (c.init.headers as Record<string, string>)["idempotency-key"],
  );
  // The same request twice sends the same key (a true retry stays idempotent)
  assert.equal(keys[0], keys[1]);
  assert.match(String(keys[0]), /^enrolment:e-1:[0-9a-f]{10}$/);
  assert.equal(idempotencyKey("e-9"), "enrolment:e-9");
  // ...and changed parameters (a new return address) get a new key, because
  // Stripe answers idempotency_error to one key reused with other parameters.
  const other = fakeStripe();
  await createCheckoutSession(
    { STRIPE_SECRET_KEY: "sk_test_x" },
    other.fetch,
  )(input({ amountMyr: "11.00" }));
  assert.notEqual(
    (other.calls[0].init.headers as Record<string, string>)["idempotency-key"],
    keys[0],
  );
});

test("the call carries the secret as a bearer token and a timeout", async () => {
  const stripe = fakeStripe();
  const port = createCheckoutSession(
    { STRIPE_SECRET_KEY: "sk_test_x" },
    stripe.fetch,
  );
  const result = await port(input());
  assert.deepEqual(result, {
    kind: "ok",
    id: "cs_test_1",
    url: "https://pay.test/s",
  });
  const { url, init } = stripe.calls[0];
  assert.equal(url, "https://api.stripe.com/v1/checkout/sessions");
  assert.equal(
    (init.headers as Record<string, string>).authorization,
    "Bearer sk_test_x",
  );
  // A hung provider must fail the submission rather than hold the request
  // open; AbortSignal.timeout is what does it.
  assert.ok(init.signal instanceof AbortSignal);
});

test("no secret reports not configured instead of throwing", async () => {
  const stripe = fakeStripe();
  const port = createCheckoutSession({}, stripe.fetch);
  assert.deepEqual(await port(input()), { kind: "not_configured" });
  assert.equal(stripe.calls.length, 0, "nothing is sent without a key");
});

test("a provider failure logs its type and code, never the key or the URL", async () => {
  const stripe = fakeStripe({
    status: 402,
    body: { error: { type: "card_error", code: "card_declined" } },
  });
  const port = createCheckoutSession(
    { STRIPE_SECRET_KEY: "sk_test_secret" },
    stripe.fetch,
  );
  const result = await port(input());
  assert.deepEqual(result, {
    kind: "failed",
    detail: "card_error/card_declined",
  });
  // The detail is what the caller logs (lib/public/register.ts), so it is the
  // whole of what can reach a log line.
  const detail = result.kind === "failed" ? result.detail : "";
  assert.ok(!detail.includes("sk_test_secret"));
  assert.ok(!detail.includes("pay.test"));
  assert.ok(!detail.includes("3200"));
});

test("a timeout is a failure named by the error, not a thrown request", async () => {
  const f = (async () => {
    throw Object.assign(new Error("timed out"), { name: "TimeoutError" });
  }) as unknown as typeof fetch;
  const port = createCheckoutSession({ STRIPE_SECRET_KEY: "sk_test_x" }, f);
  assert.deepEqual(await port(input()), {
    kind: "failed",
    detail: "TimeoutError",
  });
});

test("an amount that is not an amount never reaches the provider", async () => {
  const stripe = fakeStripe();
  const port = createCheckoutSession(
    { STRIPE_SECRET_KEY: "sk_test_x" },
    stripe.fetch,
  );
  assert.deepEqual(await port(input({ amountMyr: "0.00" })), {
    kind: "failed",
    detail: "bad_amount",
  });
  assert.equal(stripe.calls.length, 0);
});

test("configured means the secret and an absolute base, together", () => {
  const key = "sk_test_x";
  assert.equal(checkoutConfigured({}), false);
  assert.equal(checkoutConfigured({ STRIPE_SECRET_KEY: "  " }), false, "blank");
  assert.equal(
    checkoutConfigured({ STRIPE_SECRET_KEY: key }),
    false,
    "no base: Stripe refuses a relative return address",
  );
  assert.equal(
    checkoutConfigured({ STRIPE_SECRET_KEY: key, APP_BASE_URL: "/lead" }),
    false,
    "not absolute",
  );
  assert.equal(
    checkoutConfigured({
      STRIPE_SECRET_KEY: key,
      APP_BASE_URL: "https://lead.test",
    }),
    true,
  );
});

test("the base is an origin, with any path or trailing slash dropped", () => {
  assert.equal(
    appBase({ APP_BASE_URL: "https://lead.test/" }),
    "https://lead.test",
  );
  assert.equal(
    appBase({ APP_BASE_URL: "http://localhost:3000" }),
    "http://localhost:3000",
  );
  assert.equal(appBase({ APP_BASE_URL: "lead.test" }), null);
  assert.equal(appBase({}), null);
});

test("embedded session: ui_mode and return_url, no success or cancel url", () => {
  const f = sessionBody(input({ embedded: "embedded_page" }), 320000);
  assert.equal(f.get("ui_mode"), "embedded_page");
  assert.equal(f.get("return_url"), input().successUrl);
  assert.equal(f.get("success_url"), null);
  assert.equal(f.get("cancel_url"), null);
  // the three names the webhook matches on are unchanged
  assert.equal(f.get("metadata[enrolment_id]"), "e-1");
  assert.equal(f.get("client_reference_id"), "e-1");
  // a hosted session is as before
  const h = sessionBody(input(), 320000);
  assert.equal(h.get("ui_mode"), null);
  assert.equal(h.get("success_url"), input().successUrl);
});

test("embedded session answers with the client secret and no url", async () => {
  const stripe = fakeStripe({
    body: { id: "cs_test_1", url: null, client_secret: "cs_test_1_secret_x" },
  });
  const r = await createCheckoutSession(
    { STRIPE_SECRET_KEY: "sk_test_x" },
    stripe.fetch,
  )(input({ embedded: "embedded_page" }));
  assert.deepEqual(r, {
    kind: "ok",
    id: "cs_test_1",
    url: null,
    clientSecret: "cs_test_1_secret_x",
  });
  assert.equal(stripe.calls.length, 1);
  assert.match(
    String(
      (stripe.calls[0].init.headers as Record<string, string>)[
        "idempotency-key"
      ],
    ),
    /:embedded_page:[0-9a-f]{10}$/,
  );
});

test("when Stripe refuses the embedded form the visitor still gets a hosted page", async () => {
  const calls: URLSearchParams[] = [];
  const f = (async (_u: string, init: RequestInit) => {
    const body = new URLSearchParams(String(init.body as URLSearchParams));
    calls.push(body);
    return body.get("ui_mode")
      ? new Response(
          JSON.stringify({
            error: {
              type: "invalid_request_error",
              code: "parameter_invalid_enum",
            },
          }),
          { status: 400 },
        )
      : new Response(
          JSON.stringify({ id: "cs_test_2", url: "https://pay.test/s" }),
          { status: 200 },
        );
  }) as unknown as typeof fetch;
  const err = console.error;
  console.error = () => {};
  try {
    const r = await createCheckoutSession(
      { STRIPE_SECRET_KEY: "sk_test_x" },
      f,
    )(input({ embedded: "embedded_page" }));
    assert.deepEqual(r, {
      kind: "ok",
      id: "cs_test_2",
      url: "https://pay.test/s",
    });
  } finally {
    console.error = err;
  }
  assert.equal(calls.length, 2);
  assert.equal(calls[1].get("ui_mode"), null);
  assert.equal(calls[1].get("success_url"), input().successUrl);
});

test("the publishable key must look like one, and ui_mode defaults to elements (28 Dec)", () => {
  assert.equal(
    publishableKey({ STRIPE_PUBLISHABLE_KEY: "pk_test_abc123" }),
    "pk_test_abc123",
  );
  assert.equal(
    publishableKey({ STRIPE_PUBLISHABLE_KEY: "sk_test_abc123" }),
    null,
  );
  assert.equal(publishableKey({}), null);
  assert.equal(embeddedMode({}), "elements");
  assert.equal(
    embeddedMode({ STRIPE_EMBEDDED_UI_MODE: "embedded_page" }),
    "embedded_page",
  );
  assert.equal(
    embeddedMode({ STRIPE_EMBEDDED_UI_MODE: "embedded" }),
    "embedded",
  );
  assert.equal(embeddedMode({ STRIPE_EMBEDDED_UI_MODE: "junk" }), "elements");
});

test("a two-person ticket puts the second seat on the session for the webhook", () => {
  const f = sessionBody(input({ companionEnrolmentIds: ["e-2"] }), 36800);
  assert.equal(f.get("metadata[companion_enrolment_id]"), "e-2");
  assert.equal(f.get("metadata[enrolment_id]"), "e-1");
  assert.equal(
    sessionBody(input(), 36800).get("metadata[companion_enrolment_id]"),
    null,
  );
});

test("a many-people order charges the price per person and carries every seat", () => {
  const ids = Array.from(
    { length: 29 },
    (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
  );
  const f = sessionBody(
    input({ companionEnrolmentIds: ids, quantity: 30 }),
    30 * 78000,
  );
  assert.equal(f.get("line_items[0][quantity]"), "30");
  assert.equal(f.get("line_items[0][price_data][unit_amount]"), "78000");
  const meta: Record<string, string> = {};
  for (const [k, v] of f.entries()) {
    const m = /^metadata\[(.+)\]$/.exec(k);
    if (m) meta[m[1]] = v;
  }
  for (const v of Object.values(meta)) assert.ok(v.length <= 500);
  assert.deepEqual(paxIdsFrom(meta), ids);
  assert.equal(meta.companion_enrolment_id, ids[0]);
  // An amount that does not split into whole sen stays one line.
  const odd = sessionBody(input({ quantity: 3 }), 100);
  assert.equal(odd.get("line_items[0][quantity]"), "1");
  assert.equal(odd.get("line_items[0][price_data][unit_amount]"), "100");
  assert.deepEqual(paxMetadata([]), {});
  assert.deepEqual(paxIdsFrom({ companion_enrolment_id: "a" }), ["a"]);
});
