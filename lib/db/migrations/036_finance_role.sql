-- =============================================================================
-- LEAD CRM — migration 036 (22 Dec 2026)
-- Adds the `finance` role to app_user.role_code. What it may do lives in
-- lib/auth/permissions.ts (spec §6): reads everything, writes payments and
-- enrolments like operations, edits tasks, and reads the restricted Finance
-- team's enquiries without joining the team. No export, merge or settings.
--
-- Only widens the CHECK: no existing row changes. Re-running is harmless.
-- =============================================================================

BEGIN;

ALTER TABLE app_user DROP CONSTRAINT IF EXISTS app_user_role_code_check;
ALTER TABLE app_user ADD CONSTRAINT app_user_role_code_check CHECK (role_code IN
  ('super_admin','management','marketing','sales','support','operations','part_time','finance'));

COMMIT;
