import assert from "node:assert/strict";
import { it } from "node:test";
import { CLASS_RULES } from "../lib/sales/payments/charge-match.ts";

// Which class code a SalesProcess charge description points at (22 Dec 2026).
const classOf = (description: string) =>
  CLASS_RULES.find(([d]) => d.test(description))?.[1];

it("the 16 Jan Johor Bahru workshop charges point at that class", () => {
  for (const d of [
    "AI Agents 实作课 （新山） (RM240)",
    "AI Agents 实作课 （新山） (RM380)",
  ]) {
    const rule = classOf(d);
    assert.ok(rule, d);
    assert.ok(rule.test("ai-agent-workshop-2027-01-16-zh-jb"));
    assert.ok(!rule.test("claude-ai-mastery-2026-12-29-en"));
  }
});

it("a Mastery charge still points at its own date", () => {
  const rule = classOf("Claude AI Mastery @ AI365 Hub (RM780)");
  assert.ok(rule?.test("claude-ai-mastery-2027-01-13-en"));
  assert.ok(!rule?.test("claude-ai-mastery-2026-12-29-en"));
});
