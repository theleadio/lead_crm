import assert from "node:assert/strict";
import { test } from "node:test";
import {
  JANUARY_FROM,
  JANUARY_PRODUCTS,
  JANUARY_RULES,
  isPairOrder,
  pickJanuary,
} from "../lib/import/salesprocess-january.ts";

test("each product and class date has exactly one rule, and no class code repeats", () => {
  const keys = JANUARY_RULES.map((r) => `${r.product}|${r.start}`);
  assert.equal(new Set(keys).size, keys.length);
  const codes = JANUARY_RULES.map((r) => r.classCode);
  assert.equal(new Set(codes).size, codes.length);
  for (const r of JANUARY_RULES)
    assert.ok(r.start >= JANUARY_FROM, r.classCode);
});

test("product AND class date decide the class", () => {
  assert.equal(
    pickJanuary("[LIVE] Claude AI Mastery", "2027-01-09")?.classCode,
    "claude-ai-mastery-2027-01-09-zh",
  );
  assert.equal(
    pickJanuary("[LIVE] Claude AI Mastery", "2027-01-13")?.classCode,
    "claude-ai-mastery-2027-01-13-en",
  );
  // the 19 Jan Gemini class is sold under the Mastery product name
  assert.equal(
    pickJanuary("[LIVE] Claude AI Mastery", "2027-01-19")?.classCode,
    "gemini-antigravity-mastery-2027-01-19-en",
  );
  assert.equal(
    pickJanuary("AI Agents 线下实作课", "2027-01-16")?.classCode,
    "ai-agent-workshop-2027-01-16-zh-jb",
  );
});

test("a missing or different date, or another product, gives no class", () => {
  assert.equal(pickJanuary("[LIVE] Claude AI Mastery", "2027-01-10"), null);
  assert.equal(pickJanuary("[LIVE] Claude AI Mastery", null), null);
  assert.equal(pickJanuary("AI Agents 线下实作课", "2026-12-14"), null);
  assert.equal(pickJanuary("Video Editing", "2027-01-09"), null);
  assert.equal(pickJanuary(null, "2027-01-09"), null);
});

test("January products are known to the job", () => {
  assert.ok(JANUARY_PRODUCTS.has("AI Agents 线下实作课"));
  assert.ok(!JANUARY_PRODUCTS.has("AI Vibe Coding Mastery"));
});

test("a 2-person ticket is spotted", () => {
  assert.ok(isPairOrder(["AI Agents 实作课 （新山站）1月16日 @2Pax", null]));
  assert.ok(isPairOrder(["2人同行 VIP"]));
  assert.ok(
    !isPairOrder(["AI Agents 实作课 （新山站）1月16日 @1Pax", undefined]),
  );
});
