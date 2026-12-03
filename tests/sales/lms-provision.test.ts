import test from "node:test";
import assert from "node:assert/strict";
import {
  lmsClassesUrl,
  provisionLmsClass,
  ProvisionError,
  type ProvisionClassRequest,
} from "../../lib/sales/lms/provision.ts";
import { signLmsBody } from "../../lib/sales/lms/send.ts";

const req: ProvisionClassRequest = {
  clientRef: "00000000-0000-4000-8000-000000000001",
  name: "AI Agents Foundation Jan 2027",
  crmCode: "AAF-2027-01",
  course: { id: "c1", code: "aaf", name: "AI Agents Foundation" },
  startDate: "2027-01-10",
  endDate: "2027-01-11",
  language: "en",
  mode: "online",
};
const env = {
  LMS_WEBHOOK_URL: "https://lms.example.test/api/crm/events",
  LMS_HANDOFF_SECRET: "lms_secret",
};
const ID = "11111111-1111-4111-8111-111111111111";
const reply = (status: number, body: unknown) =>
  (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

test("url falls back to the webhook origin; explicit url wins", () => {
  assert.equal(lmsClassesUrl(env), "https://lms.example.test/api/crm/classes");
  assert.equal(lmsClassesUrl({ ...env, LMS_CLASSES_URL: "https://x.test/c" }), "https://x.test/c");
  assert.equal(lmsClassesUrl({}), null);
});

test("signs the body, sends the idempotency key, never the secret", async () => {
  let seen: RequestInit | undefined;
  const fake = (async (_u: string, init: RequestInit) => {
    seen = init;
    return new Response(JSON.stringify({ id: ID, slug: "aaf-2027-01", code: "AAF-2027-01" }), { status: 201 });
  }) as unknown as typeof fetch;
  const r = await provisionLmsClass(req, env, fake);
  assert.deepEqual(r, { id: ID, slug: "aaf-2027-01", code: "AAF-2027-01", created: true });
  const h = seen!.headers as Record<string, string>;
  assert.equal(h["idempotency-key"], req.clientRef);
  assert.equal(h["x-lead-signature"], signLmsBody(seen!.body as string, "lms_secret", Number(h["x-lead-timestamp"])));
  assert.ok(!JSON.stringify(seen).includes("lms_secret"));
});

test("falls back to LMS_WEBHOOK_SECRET when no handoff secret is set", async () => {
  const r = await provisionLmsClass(
    req,
    { LMS_WEBHOOK_URL: env.LMS_WEBHOOK_URL, LMS_WEBHOOK_SECRET: "old" },
    reply(201, { id: ID, slug: "a", code: "A" }),
  );
  assert.equal(r.created, true);
});

test("200 is a replay of the same clientRef", async () => {
  const r = await provisionLmsClass(req, env, reply(200, { id: ID, slug: "a", code: "A" }));
  assert.equal(r.created, false);
});

test("errors are classified; only 429/5xx/network are retryable", async () => {
  const cases: [number, unknown, string, boolean][] = [
    [401, { error: { code: "bad_signature" } }, "bad_signature", false],
    [404, { error: { code: "course_not_found" } }, "course_not_found", false],
    [409, { error: { code: "idempotency_conflict" } }, "idempotency_conflict", false],
    [400, { error: { code: "invalid" } }, "invalid", false],
    [429, {}, "unavailable", true],
    [503, {}, "unavailable", true],
  ];
  for (const [status, body, code, retryable] of cases) {
    await assert.rejects(provisionLmsClass(req, env, reply(status, body)), (e: ProvisionError) => {
      assert.equal(e.code, code);
      assert.equal(e.retryable, retryable);
      assert.doesNotMatch(e.message, /AI Agents Foundation/);
      return true;
    });
  }
});

test("network failure, missing config and a malformed reply", async () => {
  const boom = (async () => { throw new Error("down"); }) as unknown as typeof fetch;
  await assert.rejects(provisionLmsClass(req, env, boom), (e: ProvisionError) => e.retryable);
  await assert.rejects(provisionLmsClass(req, {}, boom), (e: ProvisionError) => e.code === "not_configured");
  await assert.rejects(
    provisionLmsClass(req, env, reply(201, { id: "nope", slug: "a", code: "A" })),
    (e: ProvisionError) => e.code === "bad_reply",
  );
});
