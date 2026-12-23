// The ad-lead follow-up clock (lib/deals/ad-leads.ts): pure timing rules.
import { test } from "node:test";
import assert from "node:assert/strict";
import { campaignVerdict, clockStep, HOUR, isFreeEventForm } from "../lib/deals/ad-leads.ts";

const t0 = new Date("2026-12-22T00:00:00Z");
const at = (h: number) => new Date(t0.getTime() + h * HOUR);

test("no reply: wait, then 2nd follow-up at 24 h, then lost at 48 h", () => {
  assert.equal(clockStep(t0, at(23.9), false), "wait");
  assert.equal(clockStep(t0, at(24), false), "second_follow_up");
  assert.equal(clockStep(t0, at(47.9), false), "second_follow_up");
  assert.equal(clockStep(t0, at(48), false), "lost");
});

test("a reply stops the clock", () => {
  assert.equal(clockStep(t0, at(30), true), "wait");
  assert.equal(clockStep(t0, at(100), true), "wait");
});

test("a dated free-event form never opens a deal; other forms do", () => {
  assert.equal(isFreeEventForm("LEAD - Claude Automations - 17 Dec 2026"), true);
  assert.equal(isFreeEventForm("AI Agents Foundation interest"), false);
  assert.equal(isFreeEventForm(null), false);
});

test("a campaign's class decides: RM 0 is free, a price is paid, otherwise check", () => {
  assert.equal(campaignVerdict({ linked: true, priceMyr: "0.00" }), "free_event");
  assert.equal(campaignVerdict({ linked: true, priceMyr: "2980.00" }), "paid");
  assert.equal(campaignVerdict({ linked: true, priceMyr: null }), "unknown");
  assert.equal(campaignVerdict({ linked: false, priceMyr: null }), "unknown");
});
