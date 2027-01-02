// The look-only connector for a staff member's own Claude (lib/mcp): sign-in,
// tokens and the three tools. Database cases roll back (tests/seed.ts).
import { after, afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  SESSION_COOKIE,
  signSession,
  verifySession,
} from "../lib/auth/session.ts";
import {
  CLAUDE_CALLBACK,
  authorize,
  register,
  sign,
  token,
} from "../lib/mcp/oauth.ts";
import { handleMcp } from "../lib/mcp/server.ts";
import { crossSiteWrite } from "../lib/auth/same-origin.ts";
import { closeDb, db } from "../lib/sql.ts";
import { it, newClass, newPerson, newUser } from "./seed.ts";

after(closeDb);

const CRM = "https://crm.thelead.io";
const VERIFIER = "v".repeat(50);
const env = { ...process.env };
beforeEach(() => {
  process.env.SESSION_SECRET = "x".repeat(40);
  delete process.env.META_AD_ACCOUNT_ID;
});
afterEach(() => {
  process.env = { ...env };
});

const params = (over: Record<string, string> = {}) =>
  new URLSearchParams({
    response_type: "code",
    client_id: "claude",
    redirect_uri: CLAUDE_CALLBACK,
    code_challenge: createHash("sha256").update(VERIFIER).digest("base64url"),
    code_challenge_method: "S256",
    state: "st&ate",
    resource: `${CRM}/api/mcp`,
    ...over,
  });
const ask = async (
  uid: string | null,
  method: "GET" | "POST",
  p = params(),
): Promise<Response> =>
  authorize(
    new Request(
      `${CRM}/auth/claude/authorize${method === "GET" ? `?${p}` : ""}`,
      {
        method,
        headers: uid
          ? { cookie: `${SESSION_COOKIE}=${await signSession(uid)}` }
          : {},
        body: method === "POST" ? p : undefined,
      },
    ),
  );
const trade = (form: Record<string, string>) =>
  token(
    new Request(`${CRM}/auth/claude/token`, {
      method: "POST",
      body: new URLSearchParams(form),
    }),
  );
const codeFor = async (uid: string) =>
  new URL((await ask(uid, "POST")).headers.get("location")!).searchParams.get(
    "code",
  )!;
const codeGrant = (code: string, over = {}) => ({
  grant_type: "authorization_code",
  code,
  client_id: "claude",
  redirect_uri: CLAUDE_CALLBACK,
  code_verifier: VERIFIER,
  ...over,
});
const connect = async (uid: string) =>
  (await trade(codeGrant(await codeFor(uid)))).json();
const rpc = (bearer: string | null, method: string, p?: unknown) =>
  handleMcp(
    new Request(`${CRM}/api/mcp`, {
      method: "POST",
      headers: bearer ? { authorization: `Bearer ${bearer}` } : {},
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: p }),
    }),
  );
const tool = async (bearer: string, name: string, args: object) => {
  const { result } = await (
    await rpc(bearer, "tools/call", { name, arguments: args })
  ).json();
  const raw = result.content[0].text as string;
  return {
    isError: result.isError,
    raw,
    data: result.isError ? null : JSON.parse(raw),
  };
};

it("sign-in: session first, then one question, then a code for Claude only", async () => {
  const { id } = await newUser("marketing");
  const out = await ask(null, "GET");
  const next = new URL(out.headers.get("location")!);
  assert.equal(next.pathname, "/sign-in");
  assert.match(next.searchParams.get("next")!, /^\/auth\/claude\/authorize\?/);

  const page = await ask(id, "GET");
  assert.equal(page.status, 200);
  assert.ok((await page.text()).includes('value="st&#38;ate"'));

  const yes = await ask(id, "POST");
  const to = new URL(yes.headers.get("location")!);
  assert.equal(`${to.origin}${to.pathname}`, CLAUDE_CALLBACK);
  assert.equal(to.searchParams.get("state"), "st&ate");

  for (const bad of [
    { redirect_uri: "https://evil.test/cb" },
    { redirect_uri: `${CLAUDE_CALLBACK}/x` },
    { client_id: "https://evil.test/claude.ai/" },
    { code_challenge_method: "plain" },
    { code_challenge: "" },
    { resource: "https://evil.test/api/mcp" },
  ]) {
    const res = await ask(id, "POST", params(bad as never));
    assert.equal(res.status, 400, JSON.stringify(bad));
    assert.equal(res.headers.get("location"), null);
  }
});

it("another site can't press Allow; Claude's servers can reach the rest", async () => {
  const h = new Headers({
    "sec-fetch-site": "cross-site",
    origin: "https://x.test",
  });
  assert.equal(crossSiteWrite("POST", "/auth/claude/authorize", h), true);
  for (const p of ["/api/mcp", "/auth/claude/token", "/auth/claude/register"])
    assert.equal(crossSiteWrite("POST", p, h), false, p);
});

it("register accepts only Claude's return address", async () => {
  const reg = (redirect_uris: string[]) =>
    register(
      new Request(`${CRM}/auth/claude/register`, {
        method: "POST",
        body: JSON.stringify({ redirect_uris }),
      }),
    );
  assert.equal((await reg([CLAUDE_CALLBACK])).status, 201);
  assert.equal((await reg([CLAUDE_CALLBACK, "https://evil.test"])).status, 400);
  assert.equal((await reg([])).status, 400);
});

it("a code works once, with its own verifier; refresh tokens rotate", async () => {
  const { id } = await newUser("marketing");
  const code = await codeFor(id);
  assert.equal(
    (await trade(codeGrant(code, { code_verifier: "w".repeat(50) }))).status,
    400,
  );
  const first = await trade(codeGrant(code));
  assert.equal(first.status, 200);
  assert.equal((await trade(codeGrant(code))).status, 400);

  const { refresh_token, access_token } = await first.json();
  const refresh = { grant_type: "refresh_token", refresh_token };
  const again = await trade(refresh);
  assert.equal(again.status, 200);
  assert.deepEqual(await (await trade(refresh)).json(), {
    error: "invalid_grant",
  });

  // No token passes as another kind, nor as a CRM session.
  assert.equal((await rpc(refresh_token, "ping")).status, 401);
  assert.equal(await verifySession(access_token), null);
  assert.equal((await rpc(await signSession(id), "ping")).status, 401);
  const old = sign({ typ: "access", uid: id, since: 1, exp: 2 });
  assert.equal((await rpc(old, "ping")).status, 401);
});

it("part-timers are refused; switching a user off or changing the role cuts Claude off", async () => {
  const part = await newUser("part_time");
  assert.equal((await ask(part.id, "GET")).status, 403);
  assert.equal((await ask(part.id, "POST")).status, 403);

  const { id } = await newUser("marketing");
  const t = await connect(id);
  assert.equal((await rpc(t.access_token, "ping")).status, 200);
  await db()`UPDATE app_user SET role_code = 'part_time' WHERE id = ${id}`;
  assert.equal((await rpc(t.access_token, "ping")).status, 403);
  await db()`UPDATE app_user SET role_code = 'marketing', is_active = false WHERE id = ${id}`;
  assert.equal((await rpc(t.access_token, "ping")).status, 401);
  assert.equal(
    (
      await trade({
        grant_type: "refresh_token",
        refresh_token: t.refresh_token,
      })
    ).status,
    400,
  );
});

it("no token: 401 that points Claude at the sign-in", async () => {
  const res = await rpc(null, "initialize");
  assert.equal(res.status, 401);
  assert.equal(
    res.headers.get("www-authenticate"),
    `Bearer resource_metadata="${CRM}/.well-known/oauth-protected-resource/api/mcp"`,
  );
});

it("the three tools give the report's figures and never a customer's name", async () => {
  const { id } = await newUser("marketing");
  const { access_token: t } = await connect(id);
  const ad = (
    adId: string,
    campaign: string,
    day: string,
    spend: number,
  ) => db()`
    INSERT INTO meta_ad_insight (ad_id, day, account_id, campaign_id, campaign_name,
      adset_id, adset_name, ad_name, currency, spend, impressions, clicks,
      inline_link_clicks, messages, checkouts, objective)
    VALUES (${adId}, ${day}, '1', ${campaign}, ${`Campaign ${campaign}`}, 's', 's',
      'Same name', 'MYR', ${spend}, 1000, 30, 20, 4, 2, 'OUTCOME_SALES')`;
  await ad("a1", "c1", "2031-03-10", 100);
  await ad("a2", "c1", "2031-03-10", 50);
  await ad("a3", "c2", "2031-03-11", 30);
  const person = await newPerson("Secret Customer Name");
  await db()`INSERT INTO touchpoint (person_id, channel, occurred_at, utm_campaign_id, utm_ad_id, is_first_touch)
             VALUES (${person}, 'lead_form', '2031-03-10T04:00:00Z', 'c1', 'a1', true)`;
  const [e] =
    await db()`INSERT INTO enrolment (person_id, class_id, status, created_at)
             VALUES (${person}, ${await newClass()}, 'confirmed', '2031-03-10T05:00:00Z') RETURNING id`;
  await db()`INSERT INTO payment (enrolment_id, method, status, amount_myr, paid_at)
             VALUES (${e.id}, 'stripe_card', 'succeeded', 780, '2031-03-10T05:00:00Z')`;

  const days = { from: "2031-03-10", to: "2031-03-11" };
  const s = await tool(t, "ads_and_sales_summary", days);
  assert.equal(s.data.totals.spend_myr, "180.00");
  assert.equal(s.data.totals.revenue_myr, "780.00");
  assert.equal(s.data.totals.paid_signups, 1);
  assert.equal(s.data.totals.revenue_divided_by_ad_spend, 4.33);
  assert.equal(s.data.period_before.from, "2031-03-08");
  assert.equal(s.data.period_before.spend_myr, "0.00");
  assert.equal(s.data.by_day.length, 2);
  assert.equal(s.data.ad_data.latest_day_with_ad_data, "2031-03-11");

  const c = await tool(t, "campaign_performance", days);
  const c1 = c.data.campaigns[0];
  assert.deepEqual(
    [
      c1.campaign_id,
      c1.campaign,
      c1.spend_myr,
      c1.signups,
      c1.revenue_myr,
      c1.link_ctr_percent,
    ],
    ["c1", "Campaign c1", "150.00", 1, "780.00", 2],
  );

  const a = await tool(t, "ad_performance", { ...days, campaign_id: "c1" });
  assert.deepEqual(
    a.data.ads.map((x: Record<string, unknown>) => [
      x.ad_id,
      x.spend_myr,
      x.paid_signups,
    ]),
    [
      ["a1", "100.00", 1],
      ["a2", "50.00", 0],
    ],
  );

  for (const r of [s, c, a]) {
    assert.ok(!r.raw.includes("Secret Customer Name"));
    assert.ok(!r.raw.includes(person));
  }
  const audits = await db()`SELECT after FROM audit_log
                            WHERE user_id = ${id} AND entity = 'ads_report'`;
  assert.equal(audits.length, 3);

  for (const bad of [
    { from: "2031-03-11", to: "2031-03-10" },
    { from: "2029-01-01", to: "2031-03-10" },
    { from: "yesterday", to: "2031-03-10" },
    {},
  ])
    assert.equal((await tool(t, "ads_and_sales_summary", bad)).isError, true);
});
