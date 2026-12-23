import assert from "node:assert/strict";
import { test } from "node:test";
import { canReadClassProfit } from "../lib/classes/profit.ts";
import { landingPageUrl } from "../lib/classes/landing-pages.ts";
import { timeChoices } from "../lib/classes/types.ts";

test("times go in 30-minute steps and an odd stored time is kept", () => {
  const all = timeChoices("09:00");
  assert.equal(all.length, 48);
  assert.deepEqual(all.slice(18, 21), ["09:00", "09:30", "10:00"]);
  assert.deepEqual(timeChoices("").length, 48);
  assert.deepEqual(timeChoices("09:15").slice(18, 21), [
    "09:00",
    "09:15",
    "09:30",
  ]);
});

test("a website page is shown on thelead.io, any other path on its own host", () => {
  assert.equal(
    landingPageUrl("ai.thelead.io", "/programmes-events/claude-ai-mastery"),
    "https://thelead.io/programmes-events/claude-ai-mastery/",
  );
  assert.equal(
    landingPageUrl("ai.thelead.io", "/promo"),
    "https://ai.thelead.io/promo",
  );
});

test("profit is for report readers, not part-timers", () => {
  assert.equal(canReadClassProfit({ id: "x", role: "part_time" }), false);
  assert.equal(canReadClassProfit({ id: "x", role: "finance" }), true);
});
