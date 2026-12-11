// The Astro site's server-to-server layer, without a database: request
// signing and the helpers that read the visitor and the import plan.
import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  canonicalPathWithQuery,
  signWebsiteRequest,
  verifyWebsiteRequest,
} from "../lib/website/signature.ts";
import { addChromeMounts, variantFor } from "../lib/website/chrome.ts";
import { websitePath } from "../lib/sales/sites/host.ts";
import { readSigned } from "../lib/website/auth.ts";
import { missingIp, parseVisitor, returnOriginFor } from "../lib/website/client.ts";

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

test("a call without a visitor IP is refused with 400, so one bad forwarder cannot share a rate-limit bucket", async () => {
  assert.equal(missingIp(parseVisitor({ ip: "1.2.3.4" })), null);
  const r = missingIp(parseVisitor({ userAgent: "x" }));
  assert.equal(r?.status, 400);
  assert.deepEqual(await r?.json(), { error: "client_ip_required" });
  assert.equal(missingIp(parseVisitor({ ip: "" }))?.status, 400);
});

test("websitePath adds the trailing slash only on the website's two prefixes", () => {
  assert.equal(websitePath("/certifications/x"), "/certifications/x/");
  assert.equal(websitePath("/programmes-events/x/"), "/programmes-events/x/");
  assert.equal(websitePath("/other/x"), "/other/x");
  assert.equal(websitePath("https://e.com/certifications/x"), "https://e.com/certifications/x");
});

test("the signed query is normalized: sorted, re-encoded, same whatever form it arrives in", () => {
  const a = canonicalPathWithQuery("/api/website/page", "?render=1&path=/certifications/x/");
  const b = canonicalPathWithQuery("/api/website/page", "?path=%2Fcertifications%2Fx%2F&render=1");
  assert.equal(a, "/api/website/page?path=%2Fcertifications%2Fx%2F&render=1");
  assert.equal(a, b);
  assert.equal(canonicalPathWithQuery("/api/website/class/X", ""), "/api/website/class/X");
});

test("readSigned accepts a normalized or a raw query signature, and rejects a wrong one", async () => {
  const ts = Math.floor(Date.now() / 1000);
  const url = "https://crm.test/api/website/page?render=1&path=/certifications/x/";
  const mk = (signed: string) =>
    new Request(url, {
      method: "GET",
      headers: {
        "x-lead-timestamp": String(ts),
        "x-lead-signature": signWebsiteRequest("GET", signed, "", secret, ts),
      },
    });
  const env = { WEBSITE_API_SECRET: secret };
  const norm = "/api/website/page?path=%2Fcertifications%2Fx%2F&render=1";
  assert.equal((await readSigned(mk(norm), 0, env)).ok, true);
  assert.equal((await readSigned(mk("/api/website/page?render=1&path=/certifications/x/"), 0, env)).ok, true);
  const warn = console.warn;
  console.warn = () => {};
  try {
    assert.equal((await readSigned(mk("/api/website/page?path=/other/"), 0, env)).ok, false);
  } finally {
    console.warn = warn;
  }
});

test("chrome mounts go first and last in <body>; the checkout step asks for the logo only", () => {
  const html = '<!doctype html><html><head></head><body class="x"><p>hi</p></body></html>';
  const full = addChromeMounts(html, variantFor("page"));
  assert.match(full, /<body class="x"><div id="lead-site-header" data-variant="full"><\/div><p>hi<\/p><div id="lead-site-footer"><\/div><\/body>/);
  assert.match(addChromeMounts(html, variantFor("checkout")), /data-variant="logo"/);
  assert.match(addChromeMounts(html, variantFor("thank_you")), /data-variant="full"/);
  assert.match(addChromeMounts("<p>bare</p>", "full"), /^<div id="lead-site-header"[^>]*><\/div><p>bare<\/p><div id="lead-site-footer"><\/div>$/);
});
