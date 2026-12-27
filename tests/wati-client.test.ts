import { test } from "node:test";
import assert from "node:assert/strict";
import {
  failureDetail,
  sendText,
  WatiBusy,
  WatiRefused,
} from "../lib/wati/client.ts";

// Fake 429s here must not trip the shared pause (lib/wati/guard.ts).
process.env.WATI_GUARD = "off";

const o = (status: number) => ({
  host: "https://live-mt-server.wati.io",
  token: "t",
  fetchImpl: (async () => new Response("{}", { status })) as typeof fetch,
});

test("failureDetail gives the status, never a body", async () => {
  await assert.rejects(sendText(o(401), "6011", "hi"), (e) => {
    assert.ok(e instanceof WatiRefused);
    assert.equal(failureDetail(e), "WATI refused it (401)");
    return true;
  });
  await assert.rejects(sendText(o(502), "6011", "hi"), (e) => {
    assert.equal(failureDetail(e), "WATI answered 502");
    return true;
  });
  assert.equal(
    failureDetail(new WatiBusy("WATI is busy (429)")),
    "WATI is busy (429)",
  );
  assert.equal(
    failureDetail(new TypeError("fetch failed 6011")),
    "no answer from WATI",
  );
});
