export {};
// READ-ONLY. Lists the webhook endpoints of the Stripe account: host and path,
// status and enabled events. Never prints a signing secret or the key.
// Needs STRIPE_SECRET_KEY (it may be a restricted key that cannot read them).
const key = (process.env.STRIPE_SECRET_KEY ?? "").trim();
if (!key) {
  console.error("STRIPE_SECRET_KEY is not set");
  process.exit(2);
}
const res = await fetch(
  "https://api.stripe.com/v1/webhook_endpoints?limit=100",
  {
    headers: { authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(20_000),
  },
);
if (!res.ok) {
  console.log(
    `Stripe answered ${res.status}: this key cannot list webhook endpoints`,
  );
  process.exit(0);
}
const body = (await res.json()) as {
  data: {
    url: string;
    status: string;
    livemode: boolean;
    enabled_events: string[];
  }[];
};
for (const e of body.data) {
  const u = new URL(e.url);
  console.log(
    `endpoint ${u.host}${u.pathname} | ${e.status} | ${e.livemode ? "live" : "test"} | ${e.enabled_events.join(", ")}`,
  );
}
console.log(`${body.data.length} endpoints`);

// Which company's Stripe account this key belongs to: the business name only
// (a company name, not a secret). A restricted key may not read it.
const acc = await fetch("https://api.stripe.com/v1/account", {
  headers: { authorization: `Bearer ${key}` },
  signal: AbortSignal.timeout(20_000),
});
if (acc.ok) {
  const a = (await acc.json()) as {
    business_profile?: { name?: string | null };
    settings?: { dashboard?: { display_name?: string | null } };
  };
  console.log(
    `account name: ${a.business_profile?.name ?? a.settings?.dashboard?.display_name ?? "(none set)"}`,
  );
} else {
  console.log(
    `account name: Stripe answered ${acc.status}: this key cannot read it`,
  );
}
