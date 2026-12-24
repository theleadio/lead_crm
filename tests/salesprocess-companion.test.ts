import test from "node:test";
import assert from "node:assert/strict";
import { companionOf } from "../lib/import/salesprocess-companion.ts";

const defs = [
  { id: "n", name: "同行者姓名 Companion Name" },
  { id: "p", name: "同行者电话 Companion Phone" },
  { id: "e", name: "同行者电邮 Companion Email" },
  { id: "x", name: "报名人数 Number of Pax" },
  { id: "o", name: "Other" },
];

test("a clear companion is read, email lower-cased and phone normalised", () => {
  const r = companionOf(defs, [
    { id: "n", value: "  Test   Second " },
    { id: "p", value: "012-770 0123" },
    { id: "e", value: "Second.Test@Example.com" },
    { id: "x", value: "2 Pax - RM380" },
  ]);
  assert.ok(r.ok);
  if (r.ok) {
    assert.equal(r.companion.name, "Test Second");
    assert.equal(r.companion.email, "second.test@example.com");
    assert.equal(r.companion.phone, "+60127700123");
    assert.equal(r.companion.phone9, "127700123");
  }
});

test("missing name, bad pax, or no usable contact is refused, never repaired", () => {
  const f = (v: Record<string, string>) =>
    companionOf(
      defs,
      Object.entries(v).map(([id, value]) => ({ id, value })),
    );
  assert.equal(f({ e: "a@b.co" }).ok, false);
  assert.equal(f({ n: "A B", e: "a@b.co", x: "3" }).ok, false);
  assert.equal(f({ n: "A B", e: "not-an-email", p: "123" }).ok, false);
  assert.equal(f({ n: "A B", e: "a@b.co" }).ok, true);
  assert.equal(companionOf([], [{ id: "n", value: "A" }]).ok, false);
});

import { namesAgree } from "../lib/import/salesprocess-companion.ts";

test("name rule is file 103's: same letters, one inside the other, or two shared words", () => {
  assert.equal(namesAgree("Anna Lee", "anna  lee"), true);
  assert.equal(namesAgree("ANNA LEE", "Anna Lee Marie"), true);
  assert.equal(namesAgree("Lee Marie Anna", "Anna Marie Lee"), true);
  assert.equal(namesAgree("Anna Lee", "Completely Other"), false);
  assert.equal(namesAgree("", "Anna Lee"), false);
});

test("fields are found by name when the API gives no ids, in any order, array values too", () => {
  const r = companionOf(
    [],
    [
      { id: "zz", value: "noise" },
      {
        key: "contact.companion_email",
        name: "Companion Email",
        value: "a@b.co",
      },
      { name: "Companion Name", value: "A B" },
      { name: "Number of Pax", value: ["2"] },
    ],
  );
  assert.ok(r.ok);
});
