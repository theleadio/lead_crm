// Why does the Stripe webhook not reach the CRM? Reads, never writes:
//  1. the webhook endpoints Stripe has (url, status, events, mode);
//  2. the latest checkout.session.completed events and how many endpoints
//     still owe a successful delivery (`pending_webhooks`);
//  3. what crm.thelead.io answers to an unsigned POST (expect 400 bad_signature;
//     503 means STRIPE_WEBHOOK_SECRET is not set on the site).
// Usage: node scripts/stripe-webhook-check.ts   (needs STRIPE_SECRET_KEY)
// Endpoint signing secrets are never returned by Stripe on read, and nothing
// customer-related is printed.
export {};

const key = (process.env.STRIPE_SECRET_KEY ?? "").trim();
if (!key) {
  console.error("STRIPE_SECRET_KEY is not set");
  process.exit(2);
}
const base = (process.env.APP_BASE_URL ?? "https://crm.thelead.io").replace(
  /\/+$/,
  "",
);

async function get(path: string) {
  const res = await fetch(`https://api.stripe.com/v1${path}`, {
    headers: { authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await res.json()) as Record<string, unknown>;
  if (!res.ok)
    throw new Error(
      `GET ${path.split("?")[0]} -> ${res.status} ${JSON.stringify(body.error ?? {}).slice(0, 200)}`,
    );
  return body;
}

console.log(
  `key mode: ${key.startsWith("sk_live") || key.startsWith("rk_live") ? "live" : key.startsWith("sk_test") || key.startsWith("rk_test") ? "TEST" : "unknown"}`,
);

try {
  const eps = ((await get("/webhook_endpoints?limit=100")).data ??
    []) as Record<string, unknown>[];
  console.log(`webhook endpoints: ${eps.length}`);
  for (const e of eps) {
    const events = (e.enabled_events as string[] | undefined) ?? [];
    const need = [
      "checkout.session.completed",
      "checkout.session.async_payment_succeeded",
      "charge.refunded",
    ];
    const missing = events.includes("*")
      ? []
      : need.filter((n) => !events.includes(n));
    console.log(
      `  ${String(e.id)} ${String(e.url)} status=${String(e.status)} livemode=${String(e.livemode)} ` +
        `events=${events.length} missing=[${missing.join(",")}] api_version=${String(e.api_version ?? "account default")}`,
    );
  }
  if (!eps.length)
    console.log(
      "  (none: Stripe has no endpoint in this mode, so it sends nothing)",
    );
} catch (e) {
  console.error(`endpoint list failed: ${e instanceof Error ? e.message : e}`);
}

try {
  const evs = ((await get("/events?type=checkout.session.completed&limit=10"))
    .data ?? []) as Record<string, unknown>[];
  console.log(`latest checkout.session.completed events: ${evs.length}`);
  for (const e of evs)
    console.log(
      `  ${String(e.id)} ${new Date(Number(e.created) * 1000).toISOString()} pending_webhooks=${String(e.pending_webhooks)}`,
    );
} catch (e) {
  console.error(`event list failed: ${e instanceof Error ? e.message : e}`);
}

try {
  const res = await fetch(`${base}/api/webhooks/stripe`, {
    method: "POST",
    body: "{}",
    signal: AbortSignal.timeout(15_000),
  });
  console.log(
    `unsigned POST ${base}/api/webhooks/stripe -> ${res.status} ${(await res.text()).slice(0, 120)}`,
  );
} catch (e) {
  console.error(`site probe failed: ${e instanceof Error ? e.message : e}`);
}
