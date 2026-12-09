// Spec §9.16 audit-log-tab: the list query, its filters and paging, and the
// record links. Rolled back; skipped when DATABASE_URL isn't set. Every test
// filters by its own new user, so rows other tests left don't count.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import {
  listAuditLog,
  parseAuditFilters,
  recordLinks,
} from "../lib/audit-log.ts";
import { closeDb, db, rollbackAfter } from "../lib/sql.ts";

after(closeDb);

const it = (name: string, fn: () => Promise<void>) =>
  test(name, { skip: !process.env.DATABASE_URL && "no DATABASE_URL" }, () =>
    rollbackAfter(fn),
  );

const newUser = async (name: string, isActive = true) => {
  const [u] = await db()`
    INSERT INTO app_user (email, full_name, role_code, is_active)
    VALUES (${`${crypto.randomUUID()}@lead.test`}, ${name}, 'sales', ${isActive})
    RETURNING id`;
  return u.id as string;
};

const audit = (
  userId: string | null,
  action: string,
  at: string,
  entity: string | null = null,
  entityId: string | null = null,
) => db()`
  INSERT INTO audit_log (user_id, action, entity, entity_id, at)
  VALUES (${userId}, ${action}, ${entity}, ${entityId}, ${at}::timestamptz)
  RETURNING id`;

const ago = (days: number) =>
  new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

it("newest first, last 7 days by default, with the user's name", async () => {
  const user = await newUser("Audit Tester", false);
  await audit(user, "update", ago(1));
  await audit(user, "create", ago(2));
  await audit(user, "delete", ago(9));
  const { rows, total } = await listAuditLog(parseAuditFilters({ user }));
  assert.equal(total, 2);
  assert.deepEqual(
    rows.map((r) => r.action),
    ["update", "create"],
  );
  // Deactivated staff still show by name.
  assert.equal(rows[0].who, "Audit Tester");
});

it("filters by action, record type and dates", async () => {
  const user = await newUser("Filter Tester");
  await audit(user, "update", "2026-11-01T00:30:00+08:00", "deal");
  await audit(user, "update", "2026-11-30T23:30:00+08:00", "person");
  await audit(user, "create", "2026-11-15T12:00:00+08:00", "deal");
  await audit(user, "update", "2026-12-01T00:00:00+08:00", "deal");
  const nov = { user, from: "2026-11-01", to: "2026-11-30" };
  const list = async (extra: Record<string, string>) =>
    (await listAuditLog(parseAuditFilters({ ...nov, ...extra }))).total;
  assert.equal(await list({}), 3);
  assert.equal(await list({ action: "update" }), 2);
  assert.equal(await list({ entity: "deal" }), 2);
  assert.equal(await list({ action: "update", entity: "deal" }), 1);
});

it("from after to lists nothing", async () => {
  const user = await newUser("Reversed Tester");
  await audit(user, "update", ago(1));
  const f = parseAuditFilters({ user, from: "2026-12-05", to: "2026-12-01" });
  assert.deepEqual(await listAuditLog(f), { rows: [], total: 0 });
});

it("pages of 50, stable order", async () => {
  const user = await newUser("Paging Tester");
  // 120 rows, some sharing a timestamp, so the id tie-break matters.
  for (let i = 0; i < 120; i++)
    await audit(
      user,
      "view",
      new Date(Date.now() - Math.floor(i / 3) * 60000).toISOString(),
    );
  const one = await listAuditLog(parseAuditFilters({ user }));
  const two = await listAuditLog(parseAuditFilters({ user, page: "2" }));
  const three = await listAuditLog(parseAuditFilters({ user, page: "3" }));
  assert.equal(one.total, 120);
  assert.deepEqual(
    [one.rows.length, two.rows.length, three.rows.length],
    [50, 50, 20],
  );
  const ids = [...one.rows, ...two.rows, ...three.rows].map((r) => r.id);
  assert.equal(new Set(ids).size, 120);
});

it("a row with no user shows System", async () => {
  const [row] = await audit(null, "update", ago(0));
  const { rows } = await listAuditLog(parseAuditFilters({ action: "update" }));
  assert.equal(rows.find((r) => r.id === row.id)?.who, "System");
});

it("links only records that still exist and have a page", async () => {
  const [live] = await db()`
    INSERT INTO person (full_name) VALUES ('Live person') RETURNING id`;
  const [merged] = await db()`
    INSERT INTO person (full_name, merged_into_id) VALUES ('Merged person', ${live.id})
    RETURNING id`;
  const [gone] = await db()`
    INSERT INTO person (full_name, deleted_at) VALUES ('Gone person', now())
    RETURNING id`;
  const rows = [
    { id: "r1", entity: "person", entityId: live.id },
    { id: "r2", entity: "person", entityId: gone.id },
    { id: "r3", entity: "tag", entityId: crypto.randomUUID() },
    { id: "r4", entity: null, entityId: null },
    { id: "r5", entity: "deal", entityId: crypto.randomUUID() },
    { id: "r6", entity: "person", entityId: merged.id },
    // A built-in object name must not be taken for a table.
    { id: "r7", entity: "constructor", entityId: crypto.randomUUID() },
  ];
  assert.deepEqual(await recordLinks(rows), { r1: `/people/${live.id}` });
});

it("the Deleted filter also finds person deletes (soft_delete)", async () => {
  const user = await newUser("Delete Tester");
  await audit(user, "delete", ago(1), "tag");
  await audit(user, "soft_delete", ago(1), "person");
  await audit(user, "update", ago(1), "person");
  const count = async (action: string) =>
    (await listAuditLog(parseAuditFilters({ user, action }))).total;
  assert.equal(await count("delete"), 2);
  assert.equal(await count("soft_delete"), 1);
});
