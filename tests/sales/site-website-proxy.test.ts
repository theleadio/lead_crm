import assert from "node:assert/strict";
import { test } from "node:test";
import { fromPublicOrigin, returnOrigin } from "../../lib/sales/sites/stats.ts";
import { renderDocument } from "../../lib/sales/sites/serve.ts";

test("origin check accepts the website hosts (proxy), https only", () => {
  assert.equal(fromPublicOrigin("https://thelead.io", null), true);
  assert.equal(
    fromPublicOrigin(null, "https://www.thelead.io/certifications/x"),
    true,
  );
  assert.equal(fromPublicOrigin("http://thelead.io", null), false);
  assert.equal(
    fromPublicOrigin("https://thelead.io.evil.example", null),
    false,
  );
});

test("Stripe return origin follows the website, else thelead.io (never ai.thelead.io as a fallback)", () => {
  assert.equal(returnOrigin("https://thelead.io", null), "https://thelead.io");
  assert.equal(
    returnOrigin(null, "https://www.thelead.io/certifications/x"),
    "https://www.thelead.io",
  );
  assert.equal(
    returnOrigin("https://ai.thelead.io", null),
    "https://ai.thelead.io",
  );
  assert.equal(
    returnOrigin("https://evil.example", null),
    "https://thelead.io",
  );
  assert.equal(returnOrigin(null, null), "https://thelead.io");
  assert.equal(returnOrigin("not a url", null), "https://thelead.io");
});

test("canonical only for /certifications/ pages, pointing to thelead.io", () => {
  const site = { language: "en", settings: { seo: {}, pixels: {} } } as never;
  const a = renderDocument(
    { html: "", css: "", path: "/certifications/ai-x" },
    site,
    "N",
  );
  assert.match(
    a,
    /<link rel="canonical" href="https:\/\/thelead\.io\/certifications\/ai-x\/">/,
  );
  assert.doesNotMatch(
    renderDocument({ html: "", css: "", path: "/other" }, site, "N"),
    /canonical/,
  );
});

test("render test hosts: off by default, listed hosts serve pages", async () => {
  const { routeFor, isRenderHost } =
    await import("../../lib/sales/sites/host.ts");
  const env = { SITE_RENDER_TEST_HOSTS: " Preview.example.dev " };
  assert.equal(isRenderHost("preview.example.dev"), false);
  assert.equal(isRenderHost("preview.example.dev", env), true);
  assert.deepEqual(routeFor("preview.example.dev", "/certifications/x", env), {
    action: "rewrite",
    to: "/site-render/certifications/x",
  });
  assert.deepEqual(routeFor("preview.example.dev", "/certifications/x"), {
    action: "app",
  });
  assert.deepEqual(routeFor("preview.example.dev", "/api/site/form", env), {
    action: "pass",
  });
});

test("Stripe return origin: a SITE_API_TEST_HOSTS preview counts only when env is passed", () => {
  const env = {
    SITE_API_TEST_HOSTS: "deploy-preview-31--lead-website.netlify.app",
  };
  const o = "https://deploy-preview-31--lead-website.netlify.app";
  assert.equal(returnOrigin(o, null), "https://thelead.io");
  assert.equal(returnOrigin(o, null, env), o);
  assert.equal(
    returnOrigin("https://evil.example", null, env),
    "https://thelead.io",
  );
});

test("requestHost: X-Forwarded-Host counts when it is a render host, Host otherwise", async () => {
  const { requestHost } = await import("../../lib/sales/sites/host.ts");
  const env = {
    SITE_RENDER_TEST_HOSTS: "theleadiocrm.netlify.app,preview.example.dev",
  };
  const h = (o: Record<string, string>) => ({
    get: (k: string) => o[k.toLowerCase()] ?? null,
  });
  assert.equal(
    requestHost(h({ host: "crm.thelead.io" }), env),
    "crm.thelead.io",
  );
  assert.equal(
    requestHost(
      h({
        host: "theleadiocrm.netlify.app",
        "x-forwarded-host": "preview.example.dev",
      }),
      env,
    ),
    "preview.example.dev",
  );
  assert.equal(
    requestHost(
      h({ host: "crm.thelead.io", "x-forwarded-host": "evil.example" }),
      env,
    ),
    "crm.thelead.io",
  );
  assert.equal(
    requestHost(
      h({ host: "crm.thelead.io", "x-forwarded-host": "ai.thelead.io" }),
      env,
    ),
    "ai.thelead.io",
  );
  assert.equal(
    requestHost(
      h({ host: "crm.thelead.io", "x-forwarded-host": "preview.example.dev" }),
    ),
    "crm.thelead.io",
  );
});

test("/certifications route: a non-render host is refused before any lookup", async () => {
  const { handleRender } = await import("../../lib/sales/sites/serve.ts");
  const r = await handleRender("crm.thelead.io", "/certifications/anything");
  assert.equal(r.status, 404);
});
