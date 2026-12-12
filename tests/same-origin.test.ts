import test from "node:test";
import assert from "node:assert/strict";
import { crossSiteWrite, needsSameOrigin } from "../lib/auth/same-origin.ts";
import { proxy } from "../proxy.ts";

const h = (o: Record<string, string>) => new Headers(o);

test("only writes to the staff API and sign-in routes are checked", () => {
  assert.equal(needsSameOrigin("POST", "/api/users"), true);
  assert.equal(needsSameOrigin("PATCH", "/api/people/1"), true);
  assert.equal(needsSameOrigin("DELETE", "/api/tags/1"), true);
  assert.equal(needsSameOrigin("POST", "/auth/sign-out"), true);
  assert.equal(needsSameOrigin("GET", "/api/users"), false);
  assert.equal(needsSameOrigin("POST", "/people"), false); // Server Actions
  for (const p of [
    "/api/public/leads",
    "/api/site/form",
    "/api/website/checkout",
    "/api/webhooks/stripe",
    "/api/email/unsubscribe",
    "/api/sync/participants",
  ])
    assert.equal(needsSameOrigin("POST", p), false, p);
});

test("the CRM's own pages may write", () => {
  assert.equal(
    crossSiteWrite(
      "POST",
      "/api/users",
      h({
        "sec-fetch-site": "same-origin",
        origin: "https://crm.thelead.io",
        host: "crm.thelead.io",
      }),
    ),
    false,
  );
  // Older browser: Origin only.
  assert.equal(
    crossSiteWrite(
      "POST",
      "/api/users",
      h({ origin: "https://crm.thelead.io", host: "crm.thelead.io" }),
    ),
    false,
  );
  // Behind a proxy that keeps the public name in X-Forwarded-Host.
  assert.equal(
    crossSiteWrite(
      "POST",
      "/api/users",
      h({
        origin: "https://crm.thelead.io",
        host: "internal.netlify",
        "x-forwarded-host": "crm.thelead.io",
      }),
    ),
    false,
  );
});

test("another *.thelead.io page may not write with a staff cookie", () => {
  assert.equal(
    crossSiteWrite(
      "POST",
      "/api/users",
      h({
        "sec-fetch-site": "same-site",
        origin: "https://thelead.io",
        host: "crm.thelead.io",
      }),
    ),
    true,
  );
  assert.equal(
    crossSiteWrite(
      "POST",
      "/api/users",
      h({
        "sec-fetch-site": "cross-site",
        origin: "https://evil.example",
        host: "crm.thelead.io",
      }),
    ),
    true,
  );
  assert.equal(
    crossSiteWrite(
      "PATCH",
      "/api/people/x",
      h({ origin: "https://ai.thelead.io", host: "crm.thelead.io" }),
    ),
    true,
  );
  assert.equal(
    crossSiteWrite(
      "POST",
      "/api/users",
      h({ origin: "null", host: "crm.thelead.io" }),
    ),
    true,
  );
});

test("calls that are not from a browser are left to the route's own check", () => {
  assert.equal(
    crossSiteWrite("POST", "/api/users", h({ host: "crm.thelead.io" })),
    false,
  );
});

test("the proxy answers 403 before the route runs", async () => {
  const res = await proxy(
    new Request("https://crm.thelead.io/api/users", {
      method: "POST",
      headers: {
        "sec-fetch-site": "same-site",
        origin: "https://thelead.io",
        host: "crm.thelead.io",
      },
      body: "{}",
    }) as never,
  );
  assert.equal(res?.status, 403);
  const ok = await proxy(
    new Request("https://crm.thelead.io/api/public/leads", {
      method: "POST",
      headers: {
        "sec-fetch-site": "cross-site",
        origin: "https://thelead.io",
        host: "crm.thelead.io",
      },
      body: "{}",
    }) as never,
  );
  assert.equal(ok, undefined);
});
