-- Postgres login for the Astro site's page editor (thelead.io).
-- NOT a migration and not run by any script: Shawn runs it once in the
-- Supabase SQL editor, after migration 031 and after replacing the password
-- with a generated one.
--
-- It can read and write the `website` schema and nothing else: no people,
-- payments or enrolments. Give the Astro site this role's connection string
-- (percent-encode special characters in the password, "#" -> %23), never the
-- CRM's DATABASE_URL.
--
--   postgresql://website_editor.<project-ref>:<password>@<pooler-host>:6543/postgres

create role website_editor login password 'REPLACE-WITH-A-GENERATED-PASSWORD';

grant usage on schema website to website_editor;
grant select, insert, update, delete on all tables in schema website to website_editor;
alter default privileges in schema website
  grant select, insert, update, delete on tables to website_editor;

-- The tables have row level security on; this role must be allowed through.
create policy website_editor_all on website.funnel
  for all to website_editor using (true) with check (true);
create policy website_editor_all on website.page
  for all to website_editor using (true) with check (true);
create policy website_editor_all on website.page_version
  for all to website_editor using (true) with check (true);
create policy website_editor_all on website.redirect
  for all to website_editor using (true) with check (true);
