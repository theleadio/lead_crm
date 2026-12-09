import assert from "node:assert/strict";
import { test } from "node:test";
import { isSiteApiHost } from "../../lib/sales/sites/host.ts";
import { fromPublicOrigin } from "../../lib/sales/sites/stats.ts";

test("site API hosts: public host always, test hosts only when listed", () => {
  assert.equal(isSiteApiHost("ai.thelead.io"), true);
  assert.equal(isSiteApiHost("crm.thelead.io"), false);
  assert.equal(isSiteApiHost("crm.thelead.io", {}), false);
  const env = { SITE_API_TEST_HOSTS: " CRM.thelead.io , other.example " };
  assert.equal(isSiteApiHost("crm.thelead.io", env), true);
  assert.equal(isSiteApiHost("crm.thelead.io:443", env), true);
  assert.equal(isSiteApiHost("evil.example", env), false);
});

test("origin check: a test host counts only when env is passed, and only over https", () => {
  const env = { SITE_API_TEST_HOSTS: "crm.thelead.io" };
  assert.equal(fromPublicOrigin("https://crm.thelead.io", null), false);
  assert.equal(fromPublicOrigin("https://crm.thelead.io", null, env), true);
  assert.equal(fromPublicOrigin("http://crm.thelead.io", null, env), false);
  assert.equal(fromPublicOrigin("https://ai.thelead.io", null, env), true);
  assert.equal(fromPublicOrigin("https://evil.example", null, env), false);
});
