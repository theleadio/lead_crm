import assert from "node:assert/strict";
import { test } from "node:test";
import { parseWorkshopForm } from "../lib/import/ghl-forms.ts";
import { workshopFormName } from "../lib/home/workshop-rsvp.ts";

test("the RSVP form name parses back to the same workshop", () => {
  const name = workshopFormName("Claude Business Automations", "2026-12-17");
  assert.equal(name, "LEAD - Claude Business Automations - 17 Dec 2026");
  assert.deepEqual(parseWorkshopForm(name), {
    title: "Claude Business Automations",
    language: "en",
    date: "2026-12-17",
  });
});

test("a Chinese title is a zh workshop", () => {
  const k = parseWorkshopForm(
    workshopFormName("AI 智能体工作坊", "2027-01-16"),
  );
  assert.equal(k?.language, "zh");
  assert.equal(k?.date, "2027-01-16");
});
