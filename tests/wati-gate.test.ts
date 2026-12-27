import { test } from "node:test";
import assert from "node:assert/strict";
import { replyAfterAnswer } from "../lib/wati/gate.ts";

const at = (s: number) => new Date(1_767_225_600_000 + s * 1000);
const m = (direction: "in" | "out", s: number) => ({ direction, at: at(s) });

test("a tap, the bot's answer, then a reply: the reply counts", () => {
  assert.deepEqual(
    replyAfterAnswer([m("in", 0), m("out", 5), m("in", 60)]),
    at(60),
  );
});

test("a tap alone, or a tap and the answer, is no reply", () => {
  assert.equal(replyAfterAnswer([m("in", 0)]), null);
  assert.equal(replyAfterAnswer([m("in", 0), m("out", 5)]), null);
});

test("two quick messages before the answer are not a reply to it", () => {
  assert.equal(replyAfterAnswer([m("in", 0), m("in", 3), m("out", 5)]), null);
});

test("same second as the answer is not after it", () => {
  assert.equal(replyAfterAnswer([m("in", 0), m("out", 5), m("in", 5)]), null);
});

test("the order the events arrived in does not matter", () => {
  assert.deepEqual(
    replyAfterAnswer([m("in", 60), m("in", 0), m("out", 5)]),
    at(60),
  );
});

test("an outbound message before the customer's first message is not the answer", () => {
  assert.equal(
    replyAfterAnswer([m("out", -10), m("in", 0), m("in", 30)]),
    null,
  );
});
