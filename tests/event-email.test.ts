import assert from "node:assert/strict";
import { test } from "node:test";
import {
  eventEmailContent,
  sendEventConfirmation,
} from "../lib/public/event-email.ts";
import { workshopFormName } from "../lib/sales/sites/model.ts";

const form = workshopFormName("AI365 Space Grand Opening", "2027-01-11");
const answers = (s: string) => `Occupation: BA\nChoose one session only: ${s}`;

test("names the chosen session and links only that calendar time", () => {
  const c = eventEmailContent(form, answers("Afternoon, 3PM–5PM"))!;
  assert.match(c.html, /YOUR SESSION/);
  assert.match(c.html, /20270111T150000/);
  assert.doesNotMatch(c.html, /20270111T100000/);
  assert.doesNotMatch(c.html, /BA</);
});

test("shows both sessions when none is named", () => {
  const c = eventEmailContent(form, null)!;
  assert.match(c.html, /20270111T100000/);
  assert.match(c.html, /20270111T150000/);
});

test("no email for other forms", () => {
  assert.equal(eventEmailContent("page:home", null), null);
  assert.equal(
    eventEmailContent(workshopFormName("Other talk", "2027-01-11"), null),
    null,
  );
});

test("sends once, to the address given", async () => {
  process.env.RESEND_API_KEY = "test";
  process.env.EMAIL_FROM = "LEAD <test@example.com>";
  const sent: RequestInit[] = [];
  const fake = (async (_u: unknown, init: RequestInit) => {
    sent.push(init);
    return new Response("{}");
  }) as typeof fetch;
  await sendEventConfirmation(
    { to: "a@example.com", formName: form, message: null, personId: "p1" },
    fake,
  );
  assert.equal(sent.length, 1);
  assert.deepEqual(JSON.parse(String(sent[0].body)).to, ["a@example.com"]);
});
