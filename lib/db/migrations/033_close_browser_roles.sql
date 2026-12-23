-- =============================================================================
-- LEAD CRM — migration 033 (security review, 12 Dec 2026)
-- Closes every CRM table, view and function to Supabase's browser roles.
--
-- The CRM never uses Supabase's REST API: the server reads and writes through
-- DATABASE_URL as the table owner, which RLS does not restrict. But Supabase
-- gives the `anon` and `authenticated` roles access to new tables in `public`
-- by default, and the publishable key that carries `anon` is public. 024 found
-- eight tables open that way on 12 Nov; nothing stops the next new table from
-- being open too. This makes the rule hold for all of them at once:
--   * RLS on, with no policies, on every CRM table: the browser roles see no
--     rows even if a grant comes back. The owner (the app) is not affected.
--   * every privilege revoked from both roles on the tables and views, and
--     EXECUTE on the CRM's own functions (rate_limit_take, expire_reservations,
--     class_seats_taken, …) so they can't be called through /rest/v1/rpc.
--   * future tables and functions made by `postgres` in `public` no longer get
--     those default grants.
-- The `sales` schema is not exposed to the REST API by default; it is closed
-- the same way in case someone adds it to "Exposed schemas".
--
-- Run first: /mnt/project-files/security-review/1-check-browser-access-READ-ONLY.sql
-- Safe to re-run. Skips itself on a database without the Supabase roles.
-- Rollback (don't): ALTER TABLE … DISABLE ROW LEVEL SECURITY and GRANT back.
-- =============================================================================

DO $$
DECLARE
  r text;
  t record;
  f record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    RAISE NOTICE '033: no Supabase browser roles here; nothing to do';
    RETURN;
  END IF;

  -- Tables: the CRM's (public) and the sales app's (sales schema).
  FOR t IN
    SELECT n.nspname, c.relname, c.relkind,
           pg_get_userbyid(c.relowner) = current_user
             OR (SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user)
             AS app_unaffected
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r', 'p', 'v', 'm')
      AND (n.nspname = 'sales'
           OR (n.nspname = 'public' AND c.relname = ANY (ARRAY[
             'app_setting', 'app_user', 'audit_log', 'class',
             'class_meta_campaign', 'class_notice', 'company',
             'company_membership', 'consent', 'conversation',
             'conversation_message', 'course', 'deal', 'deal_stage_history',
             'enquiry', 'enquiry_category', 'enquiry_event', 'enquiry_rule',
             'enrolment', 'enrolment_status_history', 'event_outbox',
             'holiday', 'integration_event', 'lost_reason', 'message_log',
             'meta_ad_insight', 'participant_class_label',
             'participant_entry', 'payment', 'person', 'person_tag',
             'rate_limit_hit', 'salesprocess_payment', 'tag', 'task', 'team',
             'team_member', 'touchpoint', 'consent_current', 'payment_net'])))
  LOOP
    -- RLS never limits a table's owner or a BYPASSRLS role. Run this as the
    -- role in DATABASE_URL; a table it neither owns nor bypasses is left
    -- without RLS (named in a notice) so the app can't lose its own rows.
    IF t.relkind IN ('r', 'p') AND NOT t.app_unaffected THEN
      RAISE NOTICE '033: %.% not owned by %, RLS left as is', t.nspname, t.relname, current_user;
    ELSIF t.relkind IN ('r', 'p') THEN
      EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', t.nspname, t.relname);
    END IF;
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      EXECUTE format('REVOKE ALL ON %I.%I FROM %I', t.nspname, t.relname, r);
    END LOOP;
  END LOOP;

  -- The CRM's own functions (not extension functions such as pg_trgm's).
  FOR f IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    LEFT JOIN pg_depend d ON d.objid = p.oid AND d.deptype = 'e'
    WHERE n.nspname IN ('public', 'sales') AND d.objid IS NULL
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', f.sig);
    -- The role running this is the app's (DATABASE_URL): it keeps the right.
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO CURRENT_USER', f.sig);
  END LOOP;

  -- New objects made by postgres from now on start closed.
  ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
    REVOKE ALL ON TABLES FROM anon, authenticated;
  ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
    REVOKE ALL ON FUNCTIONS FROM anon, authenticated;
END $$;
