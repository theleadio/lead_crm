import assert from "node:assert/strict";
import { test } from "node:test";
import type { Viewer } from "../lib/auth/permissions.ts";
import { readEnquiryAttachment } from "../lib/enquiries/attachment.ts";

// Bad ids or indexes are refused before the database or storage is touched.
const viewer = { id: "u", role: "support" } as unknown as Viewer;

test("a malformed enquiry id, message id or index is not found", async () => {
  const uuid = "00000000-0000-4000-8000-000000000000";
  for (const [e, m, i] of [
    ["x", uuid, 0],
    [uuid, "x", 0],
    [uuid, uuid, -1],
    [uuid, uuid, 1.5],
    [uuid, uuid, Number.NaN],
  ] as const)
    assert.deepEqual(await readEnquiryAttachment(viewer, e, m, i), {
      kind: "not_found",
    });
});
