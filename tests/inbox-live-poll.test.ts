import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAX_POLL_MS,
  nextDelay,
  POLL_MS,
  shouldRefresh,
} from "../lib/inbox/live-poll.ts";

test("a good answer keeps the normal gap", () => {
  assert.equal(nextDelay(true, 60_000), POLL_MS);
});

test("errors slow the polling down, to a cap", () => {
  let d = POLL_MS;
  const seen: number[] = [];
  for (let i = 0; i < 6; i++) seen.push((d = nextDelay(false, d)));
  assert.deepEqual(seen, [30_000, 60_000, 120_000, 120_000, 120_000, 120_000]);
  assert.equal(Math.max(...seen), MAX_POLL_MS);
});

test("the first stamp is a baseline and does not reload", () => {
  assert.equal(shouldRefresh(null, "2026-12-27T00:00:00.000Z"), false);
});

test("a changed stamp reloads, the same one does not", () => {
  assert.equal(shouldRefresh("a", "b"), true);
  assert.equal(shouldRefresh("a", "a"), false);
  assert.equal(shouldRefresh("a", null), false);
});
