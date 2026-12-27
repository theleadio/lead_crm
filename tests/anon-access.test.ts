// The Supabase publishable key is built into the Inbox page (lib/realtime/
// inbox.ts), so it must open nothing. Supabase's default gives the `anon`
// role rights on tables made in `public`; the only thing that keeps them shut
// is Row Level Security. This fails when a table in `public` is open to anon
// or authenticated with RLS off. Skips where those roles don't exist (a plain
// local Postgres). Read only.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { closeDb, db } from "../lib/sql.ts";

after(closeDb);

test("no table in public is open to anon/authenticated with RLS off", async (t) => {
  const roles = await db()`
    SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated')`;
  if (roles.length < 2) return t.skip("anon/authenticated roles not present");
  const open = await db()`
    SELECT c.relname, r.rolname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
    CROSS JOIN (VALUES ('anon'), ('authenticated')) AS r(rolname)
    WHERE c.relkind IN ('r','p') AND NOT c.relrowsecurity
      AND (has_any_column_privilege(r.rolname, c.oid, 'SELECT,INSERT,UPDATE')
           OR has_table_privilege(r.rolname, c.oid, 'DELETE'))`;
  assert.deepEqual(
    open.map((x) => `${x.relname} (${x.rolname})`),
    [],
    "a table in public is open to the browser key: enable RLS or revoke",
  );
});
