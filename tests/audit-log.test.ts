// Spec §9.16 audit-log-tab: labels, filter parsing and the changed-fields
// diff. No database.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ACTION_OPTIONS,
  actionLabel,
  changedFields,
  entityLabel,
  humanise,
  parseAuditFilters,
} from "../lib/audit-log.ts";

test("labels: known values get theirs, others are humanised", () => {
  assert.equal(actionLabel("permission_denied"), "Permission denied");
  assert.equal(actionLabel("sign_in"), "Signed in");
  assert.equal(entityLabel("person"), "Person");
  assert.equal(entityLabel("brand_new_kind"), "Brand new kind");
  assert.equal(humanise("fullName"), "Full name");
  assert.equal(humanise("owner_user_id"), "Owner user id");
});

const NOW = new Date("2026-12-09T04:00:00Z");

test("no filters: last 7 days up to now, page 1", () => {
  const f = parseAuditFilters({}, NOW);
  assert.equal(f.since.toISOString(), "2026-12-02T04:00:00.000Z");
  assert.equal(f.until, null);
  assert.equal(f.page, 1);
  assert.equal(f.datesReversed, false);
  assert.deepEqual([f.userId, f.entity, f.action], [null, null, null]);
});

test("dates are whole Malaysia days, to inclusive", () => {
  const f = parseAuditFilters({ from: "2026-11-01", to: "2026-11-30" }, NOW);
  assert.equal(f.since.toISOString(), "2026-10-31T16:00:00.000Z");
  assert.equal(f.until?.toISOString(), "2026-11-30T16:00:00.000Z");
  assert.deepEqual([f.fromDate, f.toDate], ["2026-11-01", "2026-11-30"]);
});

test("only a to date: the 7 days ending that day", () => {
  const f = parseAuditFilters({ to: "2026-11-30" }, NOW);
  assert.equal(f.since.toISOString(), "2026-11-23T16:00:00.000Z");
});

test("unknown values are ignored", () => {
  const f = parseAuditFilters(
    {
      user: "not-a-uuid",
      entity: "nonsense",
      action: "drop_table",
      from: "2026-02-31",
      to: "yesterday",
      page: "-3",
    },
    NOW,
  );
  assert.deepEqual([f.userId, f.entity, f.action], [null, null, null]);
  assert.deepEqual([f.fromDate, f.toDate, f.page], ["", "", 1]);
});

test("known values are kept; the first of repeated values wins", () => {
  const id = "11111111-2222-3333-4444-555555555555";
  const f = parseAuditFilters(
    { user: id, entity: ["deal", "person"], action: "update", page: "3" },
    NOW,
  );
  assert.deepEqual(
    [f.userId, f.entity, f.action, f.page],
    [id, "deal", "update", 3],
  );
});

test("from after to is flagged", () => {
  const f = parseAuditFilters({ from: "2026-12-05", to: "2026-12-01" }, NOW);
  assert.equal(f.datesReversed, true);
  assert.equal(
    parseAuditFilters({ from: "2026-12-01", to: "2026-12-01" }, NOW)
      .datesReversed,
    false,
  );
});

test("update: only the changed fields", () => {
  assert.deepEqual(
    changedFields({ stage: "new", owner: "A" }, { stage: "won", owner: "A" }),
    [{ field: "Stage", old: "new", new: "won" }],
  );
});

test("nested values compare by value", () => {
  assert.deepEqual(changedFields({ tags: { a: 1 } }, { tags: { a: 1 } }), []);
  assert.deepEqual(changedFields({ tags: [1] }, { tags: [1, 2] }), [
    { field: "Tags", old: "[1]", new: "[1,2]" },
  ]);
});

test("create lists every new value; delete every old one", () => {
  assert.deepEqual(changedFields(null, { fullName: "Ali", age: 3 }), [
    { field: "Full name", old: undefined, new: "Ali" },
    { field: "Age", old: undefined, new: "3" },
  ]);
  assert.deepEqual(changedFields({ reason: "test" }, null), [
    { field: "Reason", old: "test", new: undefined },
  ]);
});

test("neither side: nothing; non-objects: one Value line", () => {
  assert.deepEqual(changedFields(null, null), []);
  assert.deepEqual(changedFields(["a", "b"], ["b", "a"]), [
    { field: "Value", old: '["a","b"]', new: '["b","a"]' },
  ]);
});

test("a person delete (soft_delete) reads Deleted; the filter lists Deleted once", () => {
  assert.equal(actionLabel("soft_delete"), "Deleted");
  assert.equal(ACTION_OPTIONS.filter(([, l]) => l === "Deleted").length, 1);
  assert.equal(
    parseAuditFilters({ action: "soft_delete" }, NOW).action,
    "soft_delete",
  );
});

test("built-in object names are not labels or filter values", () => {
  assert.equal(actionLabel("constructor"), "Constructor");
  assert.equal(entityLabel("__proto__"), "Proto");
  const f = parseAuditFilters(
    { entity: "constructor", action: "toString" },
    NOW,
  );
  assert.deepEqual([f.entity, f.action], [null, null]);
});
