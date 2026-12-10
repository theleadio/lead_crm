// The Astro site's server-to-server layer, without a database: request
// signing and the helpers that read the visitor and the import plan.
import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  signWebsiteRequest,
  verifyWebsiteRequest,
} from "../lib/website/signature.ts";
import { readSigned } from "../lib/website/auth.ts";
import { parseVisitor, returnOriginFor } from "../lib/website/client.ts";
import { funnelSlug, livePath, planProblems } from "../lib/website/import-plan.ts";

const secret = "website_secret_0123456789";
const now = 1_800_000_000;

test("signature is v1=<hex HMAC-SHA256 of '<ts>.<METHOD>.<path?query>.<body>'>", () => {
  const sig = signWebsiteRequest("post", "/api/website/form", '{"a":1}', secret, now);
  const want = createHmac("sha256", secret)
    .update(`${now}.POST./api/website/form.{"a":1}`)
    .digest("hex");
  assert.equal(sig, `v1=${want}`);
});

const good = (over: Partial<Parameters<typeof verifyWebsiteRequest>[0]> = {}) => ({
  method: "POST",
  pathWithQuery: "/api/website/form",
  body: "{}",
  timestamp: String(now),
  signature: signWebsiteRequest("POST", "/api/website/form", "{}", secret, now),
  ...over,
});

test("a good signature passes; any change to method, path, body or time fails", () => {
  assert.equal(verifyWebsiteRequest(good(), secret, now), true);
  assert.equal(verifyWebsiteRequest(good({ method: "GET" }), secret, now), false);
  assert.equal(verifyWebsiteRequest(good({ pathWithQuery: "/api/website/checkout" }), secret, now), false);
  assert.equal(verifyWebsiteRequest(good({ body: '{"x":1}' }), secret, now), false);
  assert.equal(verifyWebsiteRequest(good(), secret, now + 301), false);
  assert.equal(verifyWebsiteRequest(good(), secret, now + 300), true);
});

test("a missing, short or wrong secret never passes", () => {
  assert.equal(verifyWebsiteRequest(good(), undefined, now), false);
  assert.equal(verifyWebsiteRequest(good(), "short", now), false);
  assert.equal(verifyWebsiteRequest(good(), "another_secret_0123456789", now), false);
  assert.equal(verifyWebsiteRequest(good({ signature: null }), secret, now), false);
  assert.equal(verifyWebsiteRequest(good({ timestamp: "12abc" }), secret, now), false);
});

test("readSigned: 503 with no secret, 401 on a bad signature, the body on a good one", async () => {
  const url = "https://crm.test/api/website/form";
  const ts = Math.floor(Date.now() / 1000);
  const body = '{"a":1}';
  const req = (sig: string) =>
    new Request(url, {
      method: "POST",
      body,
      headers: { "x-lead-timestamp": String(ts), "x-lead-signature": sig },
    });
  const sig = signWebsiteRequest("POST", "/api/website/form", body, secret, ts);
  const noSecret = await readSigned(req(sig), 1024, {});
  assert.equal(noSecret.ok === false && noSecret.res.status, 503);
  const bad = await readSigned(req("v1=00"), 1024, { WEBSITE_API_SECRET: secret });
  assert.equal(bad.ok === false && bad.res.status, 401);
  const ok = await readSigned(req(sig), 1024, { WEBSITE_API_SECRET: secret });
  assert.deepEqual(ok, { ok: true, body });
  const big = await readSigned(req(sig), 3, { WEBSITE_API_SECRET: secret });
  assert.equal(big.ok === false && big.res.status, 413);
});

test("readSigned signs a GET over its query string", async () => {
  const ts = Math.floor(Date.now() / 1000);
  const sig = signWebsiteRequest("GET", "/api/website/page?path=/certifications/x", "", secret, ts);
  const mk = (q: string) =>
    new Request(`https://crm.test/api/website/page?path=${q}`, {
      headers: { "x-lead-timestamp": String(ts), "x-lead-signature": sig },
    });
  assert.equal((await readSigned(mk("/certifications/x"), 0, { WEBSITE_API_SECRET: secret })).ok, true);
  const other = await readSigned(mk("/certifications/y"), 0, { WEBSITE_API_SECRET: secret });
  assert.equal(other.ok === false && other.res.status, 401);
});

test("parseVisitor keeps only strings and trims long values", () => {
  assert.deepEqual(parseVisitor(null), { ip: null, userAgent: undefined, firstTouch: undefined, lastTouch: undefined, fbp: undefined, origin: undefined });
  const v = parseVisitor({ ip: "1.2.3.4", userAgent: "x".repeat(900), fbp: 5 });
  assert.equal(v.ip, "1.2.3.4");
  assert.equal(v.userAgent?.length, 500);
  assert.equal(v.fbp, undefined);
});

test("the Stripe return origin is the website unless the caller names an allowed origin", () => {
  const env = { PUBLIC_WEBSITE_URL: "https://thelead.io", PUBLIC_ALLOWED_ORIGINS: "https://thelead.io,https://www.thelead.io" };
  assert.equal(returnOriginFor("https://www.thelead.io", env), "https://www.thelead.io");
  assert.equal(returnOriginFor("https://evil.example", env), "https://thelead.io");
  assert.equal(returnOriginFor(undefined, env), "https://thelead.io");
  assert.equal(returnOriginFor(undefined, {}), "https://thelead.io");
});

test("import plan: slug from the base path, live path, and what stops the import", () => {
  assert.equal(funnelSlug("/certifications/claude-ai-mastery"), "claude-ai-mastery");
  assert.equal(funnelSlug("/Claude-AI-Mastery/"), "claude-ai-mastery");
  assert.equal(funnelSlug("/bad_slug"), null);
  assert.equal(livePath("/x-payment", "/certifications/x-payment"), "/certifications/x-payment");
  assert.equal(livePath("/x-payment", null), "/x-payment");
  assert.deepEqual(
    planProblems([
      { id: "a", basePath: "/certifications/one", pages: [{ id: "p1", path: "/certifications/one" }] },
      { id: "b", basePath: "/other/one", pages: [{ id: "p2", path: "/certifications/one" }, { id: "p3", path: "/Bad Path" }] },
    ]),
    [
      'funnel b: slug "one" is also used by funnel a',
      'page p2: path "/certifications/one" is also used by page p1',
      'page p3: path "/Bad Path" is not a valid public path',
    ],
  );
  assert.deepEqual(planProblems([{ id: "a", basePath: "/certifications/one", pages: [{ id: "p1", path: "/certifications/one" }] }]), []);
});
