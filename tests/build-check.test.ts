import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { newerBuild } from "../lib/build-check.ts";

describe("new version note", () => {
  it("shows only when both builds are known and differ", () => {
    assert.equal(newerBuild("a1", "b2"), true);
    assert.equal(newerBuild("a1", "a1"), false);
    assert.equal(newerBuild("", "b2"), false);
    assert.equal(newerBuild("a1", ""), false);
  });
});
