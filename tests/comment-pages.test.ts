import test from "node:test";
import assert from "node:assert/strict";
import { newestCommentPages } from "../lib/github/comment-pages.ts";

test("the newest comments of a drop-box issue are on the last two pages", () => {
  assert.deepEqual(newestCommentPages(0), [1]);
  assert.deepEqual(newestCommentPages(100), [1]);
  assert.deepEqual(newestCommentPages(101), [1, 2]);
  assert.deepEqual(newestCommentPages(250), [2, 3]);
  assert.deepEqual(newestCommentPages(300), [2, 3]);
});
