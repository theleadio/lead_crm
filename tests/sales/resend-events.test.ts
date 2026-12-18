import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { verifySvixSignature } from "../../lib/sales/email/events.ts";

const key = Buffer.from("a-test-signing-key-32-bytes-long!");
const secret = `whsec_${key.toString("base64")}`;
const sign = (id: string, ts: string, body: string) =>
  `v1,${createHmac("sha256", key).update(`${id}.${ts}.${body}`).digest("base64")}`;
const now = 1_800_000_000_000;
const ts = String(now / 1000);

test("a correctly signed Resend call is accepted", () => {
  const body = '{"type":"email.opened"}';
  assert.equal(
    verifySvixSignature(
      body,
      { id: "msg_1", timestamp: ts, signature: sign("msg_1", ts, body) },
      secret,
      now,
    ),
    true,
  );
  // A rotated secret sends two signatures; either one may match.
  assert.equal(
    verifySvixSignature(
      body,
      {
        id: "msg_1",
        timestamp: ts,
        signature: `v1,AAAA ${sign("msg_1", ts, body)}`,
      },
      secret,
      now,
    ),
    true,
  );
});

test("a wrong secret, changed body, stale or missing header is refused", () => {
  const body = '{"type":"email.opened"}';
  const good = sign("msg_1", ts, body);
  const ok = (
    b: string,
    h: Partial<Record<"id" | "timestamp" | "signature", string | null>>,
    s = secret,
    n = now,
  ) =>
    verifySvixSignature(
      b,
      { id: "msg_1", timestamp: ts, signature: good, ...h },
      s,
      n,
    );
  assert.equal(
    ok(body, {}, `whsec_${Buffer.from("other").toString("base64")}`),
    false,
  );
  assert.equal(ok('{"type":"email.clicked"}', {}), false);
  assert.equal(ok(body, {}, secret, now + 10 * 60 * 1000), false);
  assert.equal(ok(body, { signature: null }), false);
  assert.equal(ok(body, { id: null }), false);
  assert.equal(ok(body, { signature: "v2," + good.slice(3) }), false);
  assert.equal(ok(body, {}, ""), false);
});
