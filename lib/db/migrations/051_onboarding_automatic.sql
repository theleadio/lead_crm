-- =============================================================================
-- 051_onboarding_automatic.sql (29 Dec 2026)
-- Automatic class onboarding emails (lib/classes/onboarding.ts):
--   onboarding_template.reminder_subject / reminder_body  the second email
--   onboarding_template.auto_on_at  NULL = off (the default). Set = on, and
--     only seats confirmed in the app from this moment on get the first email.
--   Two new kinds of send: 'confirmation' and 'class_reminder' (once per
--     address per class).
-- Also a database timer that asks GitHub to run sales-jobs at 10:05 (Malaysia)
-- on a reminder day. It needs pg_cron and the Vault secret
-- github_actions_token (scripts/sales/email-timer.sql); without them it does
-- nothing, and GitHub's own schedule sends the reminder, hours late.
-- Needs 048, 049, 050. Run it BEFORE the code goes live; the code now live
-- works with it unchanged. Safe to run again.
-- Rollback: SELECT cron.unschedule('onboarding-timer');
--   UPDATE onboarding_template SET auto_on_at = NULL;
-- =============================================================================
BEGIN;
ALTER TABLE onboarding_template
  ADD COLUMN IF NOT EXISTS reminder_subject text,
  ADD COLUMN IF NOT EXISTS reminder_body    text,
  ADD COLUMN IF NOT EXISTS auto_on_at       timestamptz;
ALTER TABLE onboarding_email
  DROP CONSTRAINT IF EXISTS onboarding_email_kind_check;
ALTER TABLE onboarding_email
  ADD CONSTRAINT onboarding_email_kind_check CHECK
    (kind IN ('manual', 'reminder', 'confirmation', 'class_reminder'));
CREATE UNIQUE INDEX IF NOT EXISTS onboarding_email_one_class_reminder
  ON onboarding_email (class_id, email_hash)
  WHERE kind = 'class_reminder' AND status <> 'failed';
COMMIT;

DO $do$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_extension WHERE extname = 'pg_cron')
  THEN RETURN; END IF;
  PERFORM cron.schedule('onboarding-timer', '5 2 * * *', $job$
    SELECT net.http_post(
      url := 'https://api.github.com/repos/theleadio/lead_crm/actions/workflows/sales-jobs.yml/dispatches',
      body := '{"ref":"main"}'::jsonb,
      headers := jsonb_build_object(
        'Authorization', 'Bearer ' || btrim(s.decrypted_secret),
        'Accept', 'application/vnd.github+json',
        'X-GitHub-Api-Version', '2022-11-28',
        'Content-Type', 'application/json',
        'User-Agent', 'lead-crm-onboarding-timer'),
      timeout_milliseconds := 10000)
    FROM vault.decrypted_secrets s
    WHERE s.name = 'github_actions_token'
      AND EXISTS (
        SELECT 1 FROM public.onboarding_template t
        JOIN public.class c ON c.id = t.class_id
        WHERE t.auto_on_at IS NOT NULL
          AND c.start_date - 3 = (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
  $job$);
END
$do$;

SELECT
  (SELECT count(*) FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'onboarding_template'
      AND column_name IN ('reminder_subject', 'reminder_body', 'auto_on_at'))
    AS new_columns,
  (SELECT count(*) FROM pg_indexes WHERE schemaname = current_schema()
      AND indexname = 'onboarding_email_one_class_reminder') AS new_indexes;
