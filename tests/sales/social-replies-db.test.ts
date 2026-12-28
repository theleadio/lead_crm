// Keyword auto-replies: which comments count, who may get a message, and that
// nobody gets two. No real call to Meta.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeDb, db } from "../../lib/sales/sql.ts";
import type { SocialAccounts } from "../../lib/sales/social/connect.ts";
import {
  claimReply,
  commentNotices,
  deleteRule,
  hasKeyword,
  listReplies,
  repliesReady,
  saveRule,
  saveTesters,
  sendReply,
  type CommentNotice,
} from "../../lib/sales/social/replies.ts";
import type { SocialError } from "../../lib/sales/social/social.ts";
import { it, newUser } from "./seed.ts";

after(closeDb);

const fb = (value: object, id = "111") => ({
  object: "page",
  entry: [{ id, changes: [{ field: "feed", value }] }],
});
const comment = { item: "comment", verb: "add", comment_id: "9_1", post_id: "111_9", message: "Info please", from: { id: "5", name: "Aina Test" } };

test("reads new comments from both networks, and nothing else", () => {
  assert.deepEqual(commentNotices(fb(comment)), [
    { channel: "facebook", commentId: "9_1", postId: "111_9", fromId: "5", fromName: "Aina Test", text: "Info please" },
  ]);
  const ig = { object: "instagram", entry: [{ id: "77", changes: [{ field: "comments", value: { comment_id: "c1", text: "info", from: { id: "6", username: "aina.t" }, media: { id: "m1" } } }] }] };
  assert.deepEqual(commentNotices(ig), [
    { channel: "instagram", commentId: "c1", postId: "m1", fromId: "6", fromName: "aina.t", text: "info" },
  ]);
  // Edited, a like, LEAD's own comment, no words, a lead notice, rubbish.
  assert.deepEqual(commentNotices(fb({ ...comment, verb: "edited" })), []);
  assert.deepEqual(commentNotices(fb({ ...comment, item: "reaction" })), []);
  assert.deepEqual(commentNotices(fb({ ...comment, from: { id: "111", name: "LEAD" } })), []);
  assert.deepEqual(commentNotices(fb({ ...comment, message: undefined })), []);
  assert.deepEqual(commentNotices({ object: "page", entry: [{ id: "1", changes: [{ field: "leadgen", value: {} }] }] }), []);
  for (const x of [null, {}, { entry: 1 }, { entry: [null] }, { object: "page", entry: [{ changes: [null] }] }])
    assert.deepEqual(commentNotices(x), []);
});

test("keywords match whole words, any case, and Chinese anywhere", () => {
  assert.ok(hasKeyword("AI please!", "ai"));
  assert.ok(!hasKeyword("maid service", "ai"));
  assert.ok(hasKeyword("ＩＮＦＯ", "info"));
  assert.ok(hasKeyword("请问课程多少钱", "课程"));
  assert.ok(hasKeyword("c++ class?", "c++"));
  assert.ok(!hasKeyword("anything", " "));
});

const n = (o: Partial<CommentNotice> = {}): CommentNotice => ({
  channel: "instagram", commentId: "c1", postId: "m1", fromId: "6", fromName: "Aina.T", text: "INFO", ...o,
});
const rule = { id: null, keywords: "info, 课程", message: "Hi! https://lead.test", channels: ["facebook", "instagram"], on: true };

it("only a tester gets a message, only for an on rule, once per person and post", async () => {
  const a = await newUser("marketing");
  await saveRule(a, rule);
  assert.equal(await claimReply(n()), null); // no testers yet
  await saveTesters(a, "@aina.t\nBen Test");
  assert.equal(await claimReply(n({ fromName: "stranger", fromId: "8" })), null);
  assert.equal(await claimReply(n({ text: "nice" })), null);
  assert.deepEqual(await claimReply(n()), { message: "Hi! https://lead.test" });
  assert.equal(await claimReply(n()), null); // the same notice again
  assert.equal(await claimReply(n({ commentId: "c2" })), null); // a second "info"
  assert.ok(await claimReply(n({ commentId: "c3", postId: "m2" })));

  const { rules } = await listReplies();
  await saveRule(a, { ...rule, id: rules[0].id, on: false });
  assert.equal(await claimReply(n({ commentId: "c4", postId: "m3" })), null);
  // 'live' is not switched on in the code yet: it must do nothing.
  await db()`UPDATE sales.social_reply_rule SET mode = 'live'`;
  assert.equal(await claimReply(n({ commentId: "c5", postId: "m4" })), null);
});

it("sends to the comment through the Page, and records a refusal without retrying", async () => {
  const a = await newUser("marketing");
  await saveRule(a, rule);
  await saveTesters(a, "aina.t");
  const calls: { url: string; body: URLSearchParams }[] = [];
  const accounts = (res: () => Response): (() => Promise<SocialAccounts>) => async () => ({
    facebook: { pageId: "111", token: "t", graphVersion: "v25.0", fetchImpl: (async (url: string, i: RequestInit) => (calls.push({ url, body: i.body as URLSearchParams }), res())) as typeof fetch },
    instagram: null,
  });
  await claimReply(n());
  assert.equal(await sendReply(n(), "Hi", accounts(() => new Response('{"recipient_id":"6","message_id":"m"}'))), true);
  assert.match(calls[0].url, /\/111\/messages$/);
  assert.deepEqual(JSON.parse(calls[0].body.get("recipient")!), { comment_id: "c1" });
  assert.deepEqual(JSON.parse(calls[0].body.get("message")!), { text: "Hi" });

  const two = n({ commentId: "c2", postId: "m2" });
  await claimReply(two);
  assert.equal(await sendReply(two, "Hi", accounts(() => new Response('{"error":{"code":10,"message":"No access"}}', { status: 403 }))), false);
  const three = n({ commentId: "c3", postId: "m3" });
  await claimReply(three);
  assert.equal(await sendReply(three, "Hi", async () => null), false);
  const { sent } = await listReplies();
  const by = (id: string) => sent.find((s) => s.commentId === id)!;
  assert.equal(by("c1").status, "sent");
  assert.match(by("c2").error!, /code 10/);
  assert.match(by("c3").error!, /META_SYSTEM_USER_TOKEN/);
});

it("rules are checked, limited to the social roles, and can be deleted", async () => {
  const sales = await newUser("sales");
  await assert.rejects(saveRule(sales, rule), (e: SocialError) => e.code === "forbidden");
  await assert.rejects(saveTesters(sales, "x"), (e: SocialError) => e.code === "forbidden");
  const a = await newUser("marketing");
  const reason = (r: string) => (e: SocialError) => e.reason === r;
  await assert.rejects(saveRule(a, { ...rule, keywords: " , " }), reason("reply_keywords"));
  await assert.rejects(saveRule(a, { ...rule, message: "" }), reason("reply_message"));
  await assert.rejects(saveRule(a, { ...rule, channels: ["x"] }), reason("pick_channel"));
  await saveRule(a, rule);
  await saveTesters(a, "aina.t");
  await claimReply(n());
  const { rules } = await listReplies();
  await deleteRule(a, rules[0].id);
  const after = await listReplies();
  assert.equal(after.rules.length, 0);
  assert.equal(after.sent.length, 1);
});

it("without migration 015 it only says it isn't ready", async () => {
  assert.equal(await repliesReady(), true);
  await db()`DROP TABLE sales.social_reply`;
  assert.equal(await repliesReady(), false);
});
