import assert from "node:assert/strict";
import test from "node:test";

// The checkout module opens a database handle lazily; importing it needs none.
const { checkCompanion } = await import("../../lib/sales/sites/checkout.ts");

const good = { fullName: "  Lee   Mei ", email: "mei@x.test", phone: "+60 12-345 6789" };

test("a complete second participant is accepted and written as three lines", () => {
  const r = checkCompanion(good, "buyer@x.test");
  assert.equal(r.ok, true);
  if (r.ok)
    assert.deepEqual(r.lines, [
      "Second participant: Lee Mei",
      "Second participant email: mei@x.test",
      "Second participant phone: +60 12-345 6789",
    ]);
});

test("missing or malformed details are named field by field", () => {
  const r = checkCompanion({ fullName: "", email: "nope", phone: "12" }, "buyer@x.test");
  assert.equal(r.ok, false);
  if (!r.ok) assert.deepEqual(Object.keys(r.fields).sort(), ["companionEmail", "companionFullName", "companionPhone"]);
  assert.equal(checkCompanion(undefined, "b@x.test").ok, false);
  assert.equal(checkCompanion("text", "b@x.test").ok, false);
});

test("the second person cannot be the buyer", () => {
  const r = checkCompanion({ ...good, email: "BUYER@x.test" }, " buyer@x.test ");
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.fields.companionEmail, "same_as_buyer");
});
