// The hand-off code (lib/auth/handoff.ts) the CRM gives thelead.io/admin.
// No database needed.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  HANDOFF_TTL,
  handoffConfig,
  isHandoffApp,
  isHandoffState,
  mayHandOff,
  signHandoff,
  verifyHandoff,
} from "../lib/auth/handoff.ts";

const SECRET = "w".repeat(40);
const STATE = "s".repeat(43);
const NOW = Date.UTC(2026, 11, 2, 9, 0, 0);
const claims = {
  uid: "00000000-0000-4000-8000-000000000001",
  role: "marketing",
  app: "website" as const,
  state: STATE,
};
const expect = { app: "website" as const, state: STATE, secret: SECRET };

test("a code round-trips with every claim", async () => {
  const code = await signHandoff(claims, SECRET, NOW);
  const got = await verifyHandoff(code, expect, NOW + 1000);
  assert.deepEqual(got, {
    ...claims,
    iat: NOW / 1000,
    exp: NOW / 1000 + HANDOFF_TTL,
  });
});

test("a code expires after 60 seconds", async () => {
  const code = await signHandoff(claims, SECRET, NOW);
  assert.ok(await verifyHandoff(code, expect, NOW + 59_000));
  assert.equal(await verifyHandoff(code, expect, NOW + 60_000), null);
});

test("a code from the future beyond the clock leeway is refused", async () => {
  const code = await signHandoff(claims, SECRET, NOW + 31_000);
  assert.equal(await verifyHandoff(code, expect, NOW), null);
  const near = await signHandoff(claims, SECRET, NOW + 29_000);
  assert.ok(await verifyHandoff(near, expect, NOW));
});

test("a code for another app is refused", async () => {
  const code = await signHandoff(claims, SECRET, NOW);
  const other = { ...expect, app: "sales" as unknown as "website" };
  assert.equal(await verifyHandoff(code, other, NOW), null);
});

test("a code signed with another secret is refused", async () => {
  const code = await signHandoff(claims, "x".repeat(40), NOW);
  assert.equal(await verifyHandoff(code, expect, NOW), null);
});

test("a tampered payload is refused", async () => {
  const code = await signHandoff(claims, SECRET, NOW);
  const [, sig] = code.split(".");
  const forged = Buffer.from(
    JSON.stringify({
      ...claims,
      role: "super_admin",
      iat: NOW / 1000,
      exp: NOW / 1000 + 60,
    }),
  ).toString("base64url");
  assert.equal(await verifyHandoff(`${forged}.${sig}`, expect, NOW), null);
  assert.equal(await verifyHandoff(`${code}.x`, expect, NOW), null);
  assert.equal(await verifyHandoff("not-a-code", expect, NOW), null);
  assert.equal(await verifyHandoff(null, expect, NOW), null);
});

test("a code with another browser's state is refused", async () => {
  const code = await signHandoff(claims, SECRET, NOW);
  const otherBrowser = { ...expect, state: "t".repeat(43) };
  assert.equal(await verifyHandoff(code, otherBrowser, NOW), null);
});

test("a missing or short secret signs nothing and accepts nothing", async () => {
  await assert.rejects(signHandoff(claims, "short", NOW));
  const code = await signHandoff(claims, SECRET, NOW);
  assert.equal(await verifyHandoff(code, { ...expect, secret: "" }, NOW), null);
  // No fallback to SESSION_SECRET when the hand-off secret is missing.
  const prev = process.env.SESSION_SECRET;
  process.env.SESSION_SECRET = SECRET;
  try {
    await assert.rejects(signHandoff(claims, undefined as never, NOW));
    const asUndefined = { ...expect, secret: undefined as never };
    assert.equal(await verifyHandoff(code, asUndefined, NOW), null);
  } finally {
    if (prev === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = prev;
  }
});

test("config refuses a hand-off secret equal to SESSION_SECRET", () => {
  const env = {
    CRM_HANDOFF_SECRET_WEBSITE: SECRET,
    HANDOFF_RETURN_WEBSITE: "https://thelead.io/.netlify/functions/admin-auth",
  };
  assert.equal(
    handoffConfig("website", { ...env, SESSION_SECRET: SECRET }),
    null,
  );
  assert.equal(
    handoffConfig("website", { ...env, SESSION_SECRET: ` ${SECRET} ` }),
    null,
  );
  assert.ok(
    handoffConfig("website", { ...env, SESSION_SECRET: "y".repeat(40) }),
  );
});

test("config fails closed without a long secret or a valid return address", () => {
  const ok = {
    CRM_HANDOFF_SECRET_WEBSITE: SECRET,
    HANDOFF_RETURN_WEBSITE: "https://thelead.io/.netlify/functions/admin-auth",
  };
  assert.equal(
    handoffConfig("website", ok)?.returnUrl.href,
    "https://thelead.io/.netlify/functions/admin-auth",
  );
  assert.equal(
    handoffConfig("website", {
      ...ok,
      CRM_HANDOFF_SECRET_WEBSITE: "x".repeat(31),
    }),
    null,
  );
  assert.equal(
    handoffConfig("website", { ...ok, HANDOFF_RETURN_WEBSITE: undefined }),
    null,
  );
  assert.equal(
    handoffConfig("website", { ...ok, HANDOFF_RETURN_WEBSITE: "/relative" }),
    null,
  );
  assert.equal(
    handoffConfig("website", {
      ...ok,
      HANDOFF_RETURN_WEBSITE: "javascript:alert(1)",
    }),
    null,
  );
  // The code rides in the address: https only, except a local test site.
  assert.equal(
    handoffConfig("website", {
      ...ok,
      HANDOFF_RETURN_WEBSITE: "http://thelead.io/.netlify/functions/admin-auth",
    }),
    null,
  );
  assert.ok(
    handoffConfig("website", {
      ...ok,
      HANDOFF_RETURN_WEBSITE:
        "http://localhost:8888/.netlify/functions/admin-auth",
    }),
  );
});

test("only page-editing roles may open the website admin", () => {
  for (const role of ["super_admin", "management", "marketing"])
    assert.equal(mayHandOff("website", role), true, role);
  for (const role of ["sales", "support", "operations", "part_time", "nobody"])
    assert.equal(mayHandOff("website", role), false, role);
});

test("only known apps and well-formed states are accepted", () => {
  assert.equal(isHandoffApp("website"), true);
  for (const app of ["sales", "toString", "__proto__", "", null])
    assert.equal(isHandoffApp(app), false, String(app));
  assert.equal(isHandoffState(STATE), true);
  for (const state of ["short", "s".repeat(129), "has space ".repeat(3), null])
    assert.equal(isHandoffState(state), false, String(state));
});
