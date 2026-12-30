import test from "node:test";
import assert from "node:assert/strict";
import {
  MIN_FILL_MS,
  OPENED_FIELD,
  TRAP_FIELD,
  botCheck,
} from "../lib/public/bot-check.ts";

const NOW = 1_800_000_000_000;
function form(opened: number | string | null, trap?: string) {
  const f = new FormData();
  if (opened !== null) f.set(OPENED_FIELD, String(opened));
  if (trap !== undefined) f.set(TRAP_FIELD, trap);
  return f;
}

test("a person who took a few seconds, or a day, passes", () => {
  assert.equal(botCheck(form(NOW - MIN_FILL_MS), NOW), "ok");
  assert.equal(botCheck(form(NOW - 60_000, ""), NOW), "ok");
  assert.equal(botCheck(form(NOW - 86_400_000), NOW), "ok");
});

test("a send that arrives too fast is told to press Send again", () => {
  assert.equal(botCheck(form(NOW - 500), NOW), "too_fast");
});

test("a filled trap, a missing stamp or a future stamp is a robot", () => {
  assert.equal(botCheck(form(NOW - 60_000, "x.com"), NOW), "trap");
  assert.equal(botCheck(form(null), NOW), "trap");
  assert.equal(botCheck(form("abc"), NOW), "trap");
  assert.equal(botCheck(form(NOW + 3_600_000), NOW), "trap");
});
