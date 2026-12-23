import { after } from "node:test";
import assert from "node:assert/strict";
import {
  createFunnel,
  getSite,
  updateSiteSettings,
} from "../../lib/sales/sites/admin.ts";
import {
  publishPage,
  setRedirect,
  unpublishPage,
} from "../../lib/sales/sites/publish.ts";
import {
  handleRender,
  pageResponse,
  renderDocument,
  resolve,
} from "../../lib/sales/sites/serve.ts";
import { closeDb } from "../../lib/sales/sql.ts";
import { it, newUser } from "./seed.ts";
import { paraPage, setDraftTree } from "./sites-fixtures.ts";

after(closeDb);

const settings = {
  pixels: { meta: "123456789", google: "G-ABCDE12345", tiktok: "bad id'<" },
  capi: false,
  paymentMode: "test" as const,
  seo: { title: "My <Title>" },
  privacyUrl: "https://example.com/privacy",
};

async function published() {
  const m = await newUser("marketing");
  const base = `/t-${crypto.randomUUID().slice(0, 8)}`;
  const { siteId } = await createFunnel(m, {
    name: "F",
    language: "zh",
    basePath: base,
  });
  let s = (await getSite(m, siteId))!;
  await updateSiteSettings(m, siteId, settings, s.version);
  s = (await getSite(m, siteId))!;
  const page = s.steps[0];
  await setDraftTree(page.id, paraPage("hello"));
  const r = await publishPage(m, page.id, page.version);
  assert.equal(r.kind, "ok");
  return { m, base, page };
}

it("unknown path on ai.thelead.io returns the holding page with 404, not a sign-in redirect", async () => {
  const r = await resolve(
    "ai.thelead.io",
    "/nope-" + crypto.randomUUID().slice(0, 8),
  );
  assert.deepEqual(r, { kind: "holding", language: "en", status: 404 });
});

it("an unlisted old path on the public host goes to thelead.io, keeping its query", async () => {
  const res = await handleRender(
    "ai.thelead.io",
    "/automations",
    "?utm_source=fb",
  );
  assert.equal(res.status, 301);
  assert.equal(
    res.headers.get("Location"),
    "https://thelead.io/?utm_source=fb",
  );
});

it("an unknown website page path stays a 404 holding page (thelead.io proxies it here, so no loop)", async () => {
  const res = await handleRender(
    "ai.thelead.io",
    "/certifications/nope-" + crypto.randomUUID().slice(0, 8),
  );
  assert.equal(res.status, 404);
  assert.equal(res.headers.get("Location"), null);
  assert.match(await res.text(), /This page is not available/);
});

it("a test render host keeps the 404 holding page for an unknown path", async () => {
  const prev = process.env.SITE_RENDER_TEST_HOSTS;
  process.env.SITE_RENDER_TEST_HOSTS = "render-test.example";
  try {
    const res = await handleRender("render-test.example", "/automations");
    assert.equal(res.status, 404);
    assert.equal(res.headers.get("Location"), null);
  } finally {
    if (prev === undefined) delete process.env.SITE_RENDER_TEST_HOSTS;
    else process.env.SITE_RENDER_TEST_HOSTS = prev;
  }
});

it("the render handler refuses a non-public host", async () => {
  assert.equal((await handleRender("app.example.com", "/")).status, 404);
});

it("setRedirect refuses protocol-relative and backslash targets", async () => {
  const m = await newUser("marketing");
  for (const to of [
    "//evil.com",
    "/\\evil.com",
    "\\\\evil.com",
    "http://x.com",
    "javascript:x",
  ]) {
    await assert.rejects(
      setRedirect(
        m,
        "ai.thelead.io",
        `/r-${crypto.randomUUID().slice(0, 8)}`,
        to,
      ),
      /https URL or a path/,
      to,
    );
  }
});

it("a redirect route answers its target", async () => {
  const m = await newUser("marketing");
  const path = `/r-${crypto.randomUUID().slice(0, 8)}`;
  await setRedirect(m, "ai.thelead.io", path, "https://example.com/x");
  assert.deepEqual(await resolve("ai.thelead.io", path), {
    kind: "redirect",
    to: "https://example.com/x",
  });
  const res = await handleRender("ai.thelead.io", path);
  assert.equal(res.status, 301);
  assert.equal(res.headers.get("Location"), "https://example.com/x");
  assert.equal(res.headers.get("Cache-Control"), "public, max-age=300");
  const q = await handleRender(
    "ai.thelead.io",
    path,
    "?utm_campaign=jan&fbclid=abc",
  );
  assert.equal(
    q.headers.get("Location"),
    "https://example.com/x?utm_campaign=jan&fbclid=abc",
  );
});

it("a published page returns its html with the cache tag and CSP", async () => {
  const { base, page } = await published();
  const r = await resolve("ai.thelead.io", base + "/");
  assert.equal(r.kind, "page");
  if (r.kind !== "page") return;
  const res = pageResponse(r);
  assert.equal(res.headers.get("Netlify-Cache-Tag"), `page:${page.id}`);
  assert.match(
    res.headers.get("Content-Security-Policy")!,
    /script-src 'self' 'nonce-[^']+' https:\/\/connect\.facebook\.net/,
  );
  const c = res.headers.get("Content-Security-Policy")!;
  for (const d of [
    "form-action 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "connect-src 'self'",
    "https://px.ads.linkedin.com",
    "https://*.google-analytics.com",
    "https://analytics.tiktok.com",
    "https://www.facebook.com",
    "https://challenges.cloudflare.com",
  ])
    assert.ok(c.includes(d), d);
  assert.match(await res.text(), />hello<\/p>/);
});

it("SEO title and Meta pixel id appear, invalid or unset pixels do not", async () => {
  const { base } = await published();
  const r = await resolve("ai.thelead.io", base);
  assert.equal(r.kind, "page");
  if (r.kind !== "page") return;
  const html = renderDocument(r, r.site, "N0NCE");
  assert.match(html, /<title>My &lt;Title&gt;<\/title>/);
  assert.match(html, /fbq\('init','123456789'\)/);
  assert.match(html, /gtag\('config','G-ABCDE12345'\)/);
  assert.doesNotMatch(html, /ttq|linkedin/);
  assert.match(html, /<script nonce="N0NCE">/);
  assert.match(html, /\/site\/runtime\.js/);
  assert.match(
    html,
    /<link rel="stylesheet" href="\/site\/runtime\.css"><style>/,
  ); // before the page CSS so it can override
  assert.doesNotMatch(html, /data-turnstile/);
  const prev = process.env.TURNSTILE_SITE_KEY;
  try {
    process.env.TURNSTILE_SITE_KEY = "0x4AAAAAAAkey_ok-1";
    assert.match(
      renderDocument(r, r.site, "N"),
      /<html lang="\w+" data-turnstile="0x4AAAAAAAkey_ok-1">/,
    );
    process.env.TURNSTILE_SITE_KEY = 'bad"><script>';
    assert.doesNotMatch(renderDocument(r, r.site, "N"), /data-turnstile/);
  } finally {
    if (prev === undefined) delete process.env.TURNSTILE_SITE_KEY;
    else process.env.TURNSTILE_SITE_KEY = prev;
  }
  assert.match(
    html,
    new RegExp(
      `<meta name="lead-page" content="${r.pageId}"><meta name="lead-variant" content="A">`,
    ),
  );
  assert.doesNotMatch(
    renderDocument({ html: "", css: "" }, r.site, "N"),
    /lead-page/,
  );
});

it("an unpublished page shows the holding page in its language, status 200", async () => {
  const { m, base, page } = await published();
  await unpublishPage(m, page.id);
  assert.deepEqual(await resolve("ai.thelead.io", base), {
    kind: "holding",
    language: "zh",
    status: 200,
  });
});
