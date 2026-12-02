import test from "node:test";
import assert from "node:assert/strict";
import { isGatedPath } from "../lib/auth/gated-routes.ts";

test("CRM and sales screens need a session", () => {
  for (const p of ["/people", "/deals/1", "/website", "/home", "/automations/new", "/email/x", "/payments", "/sites/editor/1", "/social/library"]) {
    assert.equal(isGatedPath(p), true, p);
  }
});

test("public pages and the public API stay open", () => {
  for (const p of ["/", "/sign-in", "/register/AI-1", "/schedule", "/enquiry", "/help", "/zh/help", "/api/public/leads", "/api/webhooks/stripe", "/site-render/x", "/auth/handoff"]) {
    assert.equal(isGatedPath(p), false, p);
  }
});
