import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PUBLISHABLE_KEY,
  DEFAULT_SUPABASE_URL,
  announceInboxChange,
  inboxRealtime,
  inboxTopic,
} from "../lib/realtime/inbox.ts";

const SECRET = "x".repeat(40);
const ENV = {
  SESSION_SECRET: SECRET,
  NEXT_PUBLIC_SUPABASE_URL: "https://abc.supabase.co/",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
  SUPABASE_SERVICE_ROLE_KEY: "service-test",
} as unknown as NodeJS.ProcessEnv;

describe("inbox realtime", () => {
  it("the topic is secret-derived, stable and not the secret", () => {
    const t = inboxTopic(SECRET)!;
    assert.match(t, /^inbox-[0-9a-f]{32}$/);
    assert.equal(t, inboxTopic(SECRET));
    assert.notEqual(t, inboxTopic("y".repeat(40)));
    assert.equal(inboxTopic("short"), null);
    assert.equal(inboxTopic(undefined), null);
  });

  it("the page gets settings only when the URL and secret are set", () => {
    const r = inboxRealtime(ENV)!;
    assert.equal(r.url, "https://abc.supabase.co");
    assert.equal(r.key, "sb_publishable_test");
    assert.equal(r.topic, inboxTopic(SECRET));
    // No key set: the built-in public key is used (a service_role key never).
    assert.equal(
      inboxRealtime({ ...ENV, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "" })?.key,
      DEFAULT_PUBLISHABLE_KEY,
    );
    assert.match(DEFAULT_PUBLISHABLE_KEY, /^sb_publishable_/);
    assert.equal(
      inboxRealtime({ ...ENV, NEXT_PUBLIC_SUPABASE_URL: "" })?.url,
      DEFAULT_SUPABASE_URL,
    );
    assert.equal(inboxRealtime({ ...ENV, SESSION_SECRET: "" }), null);
    assert.equal(
      inboxRealtime({ ...ENV, NEXT_PUBLIC_SUPABASE_URL: "http://x" }),
      null,
    );
  });

  it("the signal carries no data and goes to the secret topic", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    await announceInboxChange(ENV, (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(null, { status: 202 });
    }) as unknown as typeof fetch);
    assert.equal(calls.length, 1);
    assert.equal(
      calls[0].url,
      "https://abc.supabase.co/realtime/v1/api/broadcast",
    );
    const body = JSON.parse(String(calls[0].init.body));
    assert.deepEqual(body.messages, [
      {
        topic: inboxTopic(SECRET),
        event: "changed",
        payload: {},
        private: false,
      },
    ]);
  });

  it("does nothing when unset, and never throws when the call fails", async () => {
    let n = 0;
    const f = (async () => {
      n++;
      throw new Error("down");
    }) as unknown as typeof fetch;
    await announceInboxChange(
      { SESSION_SECRET: SECRET } as unknown as NodeJS.ProcessEnv,
      f,
    );
    assert.equal(n, 0);
    await announceInboxChange(ENV, f);
    assert.equal(n, 1);
  });
});
