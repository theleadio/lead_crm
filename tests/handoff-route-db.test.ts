// GET /auth/handoff (handOff in lib/auth/flow.ts): the CRM sending a signed-in
// user to thelead.io/admin with a code. Database cases run in a rolled-back
// transaction (tests/seed.ts); AI365 is a fake fetch.
import { after, afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import {
  NEXT_COOKIE,
  STATE_COOKIE,
  finishSignIn,
  handOff,
} from "../lib/auth/flow.ts";
import { verifyHandoff } from "../lib/auth/handoff.ts";
import { SESSION_COOKIE, signSession } from "../lib/auth/session.ts";
import { closeDb, db } from "../lib/sql.ts";
import { it, newUser } from "./seed.ts";

after(closeDb);

const SECRET = "w".repeat(40);
const RETURN = "https://thelead.io/.netlify/functions/admin-auth";
const STATE = "s".repeat(43);
const env = { ...process.env };

beforeEach(() => {
  Object.assign(process.env, {
    SESSION_SECRET: "x".repeat(40),
    CRM_HANDOFF_SECRET_WEBSITE: SECRET,
    HANDOFF_RETURN_WEBSITE: RETURN,
    AI365_BASE_URL: "https://ai365.test",
    AI365_HANDOFF_SECRET: "handoff-secret-for-tests",
  });
});
afterEach(() => {
  process.env = { ...env };
});

const handoffUrl = (query = `app=website&state=${STATE}`) =>
  `https://crm.test/auth/handoff?${query}`;
const request = (url: string, cookies: Record<string, string> = {}) =>
  new Request(url, {
    headers: {
      cookie: Object.entries(cookies)
        .map(([k, v]) => `${k}=${v}`)
        .join("; "),
      "x-forwarded-for": "198.51.100.7",
    },
  });
const signedIn = async (uid: string, url = handoffUrl()) =>
  request(url, { [SESSION_COOKIE]: await signSession(uid) });
const auditRows = async (action: string) =>
  await db()`SELECT user_id, after, host(ip) AS ip FROM audit_log
             WHERE action = ${action} ORDER BY at DESC, id DESC`;

it("marketing gets a code for the website admin, audited", async () => {
  const { id } = await newUser("marketing");
  const res = await handOff(await signedIn(id));
  assert.equal(res.status, 302);
  assert.equal(res.headers.get("referrer-policy"), "no-referrer");
  assert.equal(res.headers.get("cache-control"), "no-store");
  const to = new URL(res.headers.get("location")!);
  assert.equal(`${to.origin}${to.pathname}`, RETURN);
  assert.equal(to.searchParams.get("state"), STATE);
  const claims = await verifyHandoff(to.searchParams.get("code"), {
    app: "website",
    state: STATE,
    secret: SECRET,
  });
  assert.equal(claims?.uid, id);
  assert.equal(claims?.role, "marketing");

  const [row] = await auditRows("sso_handoff");
  assert.deepEqual(
    { user: row.user_id, after: row.after, ip: row.ip },
    { user: id, after: { app: "website" }, ip: "198.51.100.7" },
  );
});

it("support is refused with a no-access page, audited", async () => {
  const { id } = await newUser("support");
  const res = await handOff(await signedIn(id));
  assert.equal(res.status, 403);
  assert.match(await res.text(), /You don't have access to this/);
  assert.equal(res.headers.get("location"), null);
  const [row] = await auditRows("sso_handoff_denied");
  assert.equal(row.user_id, id);
  assert.deepEqual(row.after, { app: "website" });
  assert.equal((await auditRows("sso_handoff")).length, 0);
});

it("a user deactivated after sign-in is refused", async () => {
  const { id } = await newUser("marketing");
  const req = await signedIn(id);
  await db()`UPDATE app_user SET is_active = false WHERE id = ${id}`;
  const res = await handOff(req);
  assert.equal(res.status, 403);
  assert.match(await res.text(), /account isn't active/);
  assert.equal((await auditRows("sso_handoff_denied"))[0].user_id, id);
});

it("an extra return address in the request is ignored", async () => {
  const { id } = await newUser("management");
  const res = await handOff(
    await signedIn(
      id,
      handoffUrl(
        `app=website&state=${STATE}&return=https%3A%2F%2Fevil.test%2F&returnUrl=https%3A%2F%2Fevil.test%2F`,
      ),
    ),
  );
  const to = new URL(res.headers.get("location")!);
  assert.equal(`${to.origin}${to.pathname}`, RETURN);
});

test("an unknown app or a missing or malformed state → 400, no code", async () => {
  for (const query of [
    `app=sales&state=${STATE}`,
    `app=__proto__&state=${STATE}`,
    "app=website",
    "app=website&state=short",
  ]) {
    const res = await handOff(request(handoffUrl(query)));
    assert.equal(res.status, 400, query);
  }
});

test("no secret, a short one or no return address → unavailable, no code", async () => {
  for (const unset of [
    { CRM_HANDOFF_SECRET_WEBSITE: "" },
    { CRM_HANDOFF_SECRET_WEBSITE: "x".repeat(31) },
    { HANDOFF_RETURN_WEBSITE: "" },
  ]) {
    Object.assign(process.env, unset);
    const res = await handOff(request(handoffUrl()));
    assert.equal(res.status, 503);
    assert.match(await res.text(), /Sign-in unavailable/);
    process.env.CRM_HANDOFF_SECRET_WEBSITE = SECRET;
    process.env.HANDOFF_RETURN_WEBSITE = RETURN;
  }
});

it("not signed in: straight to AI365, then back to the same hand-off", async () => {
  const res = await handOff(request(handoffUrl()));
  assert.equal(res.status, 302);
  const signIn = new URL(res.headers.get("location")!);
  assert.equal(signIn.pathname, "/auth/ai365/start");
  const next = signIn.searchParams.get("next")!;
  assert.equal(next, `/auth/handoff?app=website&state=${STATE}`);

  // AI365 comes back to the callback with that next kept in its cookie.
  const [u] = await db()`
    INSERT INTO app_user (email, full_name, role_code)
    VALUES ('handoff.boss@lead.test', 'Boss', 'management') RETURNING id`;
  const fetchFn = (async () =>
    Response.json({
      email: "handoff.boss@lead.test",
    })) as unknown as typeof fetch;
  const state = "a".repeat(43);
  const back = await finishSignIn(
    request(`https://crm.test/auth/ai365/callback?code=c&state=${state}`, {
      [STATE_COOKIE]: state,
      [NEXT_COOKIE]: encodeURIComponent(next),
    }),
    fetchFn,
  );
  assert.equal(back.headers.get("location"), handoffUrl());
  const session = back.headers
    .getSetCookie()
    .find((c) => c.startsWith(`${SESSION_COOKIE}=`))!
    .split(";")[0]
    .slice(SESSION_COOKIE.length + 1);

  const done = await handOff(
    request(handoffUrl(), { [SESSION_COOKIE]: session }),
  );
  const to = new URL(done.headers.get("location")!);
  const claims = await verifyHandoff(to.searchParams.get("code"), {
    app: "website",
    state: STATE,
    secret: SECRET,
  });
  assert.equal(claims?.uid, u.id);
});
