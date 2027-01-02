// READ-ONLY. Why is a sign-up still Reserved? For each CRM Checkout Session of
// the last N hours: the session's status, its payment's status and failure
// code, and the Stripe events for it. Then the other succeeded charges of the
// same hours in both Stripe accounts, and whether the payer is one of the
// unpaid buyers above (yes/no only). Writes nothing. The repo and its logs are
// public: no name, email, phone or full Stripe id is printed.
// Usage: node scripts/stripe-session-check.ts [hours]   (default 24, max 336)
// Needs DATABASE_URL and STRIPE_SECRET_KEY; STRIPE_AI365_SECRET_KEY optional.
import { closeDb, db } from "../lib/sql.ts";

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const tail = (v: unknown) => String(v ?? "-").slice(-8);
const at = (v: unknown) =>
  v ? new Date(Number(v) * 1000).toISOString().slice(0, 19) : "-";

const key = (process.env.STRIPE_SECRET_KEY ?? "").trim();
const hours = Number(process.argv[2] ?? 24);
if (!key || !(hours > 0 && hours <= 336)) {
  console.error("STRIPE_SECRET_KEY is needed, and hours from 1 to 336");
  process.exit(2);
}
const since = Math.floor(Date.now() / 1000) - Math.round(hours * 3600);

async function list(secret: string, path: string, q: [string, string][]) {
  const out: Obj[] = [];
  let after = "";
  for (let page = 0; page < 20; page++) {
    const p = new URLSearchParams([
      ["limit", "100"],
      ["created[gte]", String(since)],
      ...q,
    ]);
    if (after) p.set("starting_after", after);
    const res = await fetch(`https://api.stripe.com/v1/${path}?${p}`, {
      headers: { authorization: `Bearer ${secret}` },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      console.log(`${path}: Stripe answered ${res.status}, not read`);
      return null;
    }
    const body = (await res.json()) as { data: Obj[]; has_more: boolean };
    out.push(...body.data);
    if (!body.has_more || !body.data.length) return out;
    after = String(body.data[body.data.length - 1].id);
  }
  console.log(`${path}: stopped at ${out.length}, there are more`);
  return out;
}

const sql = db();
const words = (s: unknown) =>
  String(s ?? "")
    .toLowerCase()
    .split(/[^\p{L}]+/u)
    .filter(Boolean)
    .sort()
    .join(" ");
const digits = (s: unknown) =>
  String(s ?? "")
    .replace(/\D/g, "")
    .slice(-8);
const unpaid: { ref: string; email: string; phone: string; name: string }[] =
  [];

const sessions = await list(key, "checkout/sessions", [
  ["expand[]", "data.payment_intent"],
]);
const events = await list(
  key,
  "events",
  [
    "checkout.session.completed",
    "checkout.session.expired",
    "checkout.session.async_payment_succeeded",
    "checkout.session.async_payment_failed",
    "payment_intent.created",
    "payment_intent.requires_action",
    "payment_intent.processing",
    "payment_intent.succeeded",
    "payment_intent.payment_failed",
    "payment_intent.canceled",
    "charge.pending",
    "charge.succeeded",
    "charge.failed",
  ].map((t) => ["types[]", t] as [string, string]),
);
console.log(`sessions in last ${hours}h: ${sessions?.length ?? "not read"}`);
for (const s of sessions ?? []) {
  const pi = obj(s.payment_intent);
  const err = obj(pi.last_payment_error);
  const ref = String(obj(s.metadata).enrolment_id ?? "");
  const [e] = /^[0-9a-f-]{36}$/i.test(ref)
    ? await sql`
        SELECT e.status, c.code, p.email, p.phone, p.full_name,
               (SELECT count(*)::int FROM payment y WHERE y.enrolment_id = e.id) AS payments
        FROM enrolment e JOIN class c ON c.id = e.class_id
        JOIN person p ON p.id = e.person_id WHERE e.id = ${ref}`
    : [];
  console.log(
    [
      `SESSION ${tail(s.id)}`,
      `created ${at(s.created)}`,
      `expires ${at(s.expires_at)}`,
      `MYR ${(Number(s.amount_total) / 100).toFixed(2)}`,
      `status=${s.status}`,
      `payment_status=${s.payment_status}`,
      `offered=${((s.payment_method_types as string[]) ?? []).join(",")}`,
      pi.id
        ? `payment=${pi.status} created ${at(pi.created)}`
        : "payment=none made",
      err.type
        ? `error=${err.type}/${err.code ?? "-"}/${err.decline_code ?? "-"} by ${obj(err.payment_method).type ?? "-"}`
        : "error=none",
      e
        ? `CRM ${ref.slice(0, 8)} ${e.code} ${e.status} payments=${e.payments}`
        : "CRM no seat",
    ].join(" | "),
  );
  for (const v of (events ?? []).toReversed()) {
    const o = obj(obj(v.data).object);
    if (
      o.id === s.id ||
      (pi.id && (o.id === pi.id || o.payment_intent === pi.id))
    )
      console.log(
        `  event ${at(v.created)} ${v.type} undelivered=${v.pending_webhooks}`,
      );
  }
  if (e && !e.payments)
    unpaid.push({
      ref: ref.slice(0, 8),
      email: String(e.email ?? "")
        .trim()
        .toLowerCase(),
      phone: digits(e.phone),
      name: words(e.full_name),
    });
}

for (const [account, secret] of [
  ["main", key],
  ["AI365", (process.env.STRIPE_AI365_SECRET_KEY ?? "").trim()],
]) {
  if (!secret) {
    console.log(`${account}: no key here, not read`);
    continue;
  }
  const charges = await list(secret, "charges", []);
  console.log(`${account} charges: ${charges?.length ?? "not read"}`);
  for (const c of charges ?? []) {
    const b = obj(c.billing_details);
    const email = String(b.email ?? c.receipt_email ?? "")
      .trim()
      .toLowerCase();
    const who = unpaid.filter(
      (u) =>
        (email && u.email === email) ||
        (digits(b.phone).length === 8 && u.phone === digits(b.phone)) ||
        (words(b.name) && u.name === words(b.name)),
    );
    console.log(
      [
        `  CHARGE ${tail(c.id)}`,
        at(c.created),
        `${String(c.currency).toUpperCase()} ${(Number(c.amount) / 100).toFixed(2)}`,
        c.status,
        obj(c.payment_method_details).type ?? "-",
        `unpaid buyer above: ${who.map((u) => u.ref).join(",") || "no"}`,
      ].join(" | "),
    );
  }
}
console.log("done, nothing written");
await closeDb();
