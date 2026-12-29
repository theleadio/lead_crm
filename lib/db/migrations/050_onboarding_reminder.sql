-- =============================================================================
-- 050_onboarding_reminder.sql (29 Dec 2026)
-- Two changes to class onboarding emails (lib/classes/onboarding.ts):
--   1. Staff can send the email again to someone who already has it. Each
--      email is now numbered (round) per seat and address, and the number is
--      unique, so two presses of one screen still send only once.
--   2. One automatic reminder to students who haven't opened it, switched on
--      per class (onboarding_template.remind, off by default). The database
--      allows one reminder per address per class, ever.
-- Needs 048 and 049. Run it BEFORE the code goes live; the code now live works
-- with it unchanged. Safe to run again.
-- Rollback: DROP INDEX onboarding_email_one_reminder; the two "once_per"
-- indexes of 048 can only be restored while nobody has been sent a second one.
-- =============================================================================
BEGIN;
ALTER TABLE onboarding_template
  ADD COLUMN IF NOT EXISTS remind boolean NOT NULL DEFAULT false;
ALTER TABLE onboarding_email
  ADD COLUMN IF NOT EXISTS round int NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS kind  text NOT NULL DEFAULT 'manual'
    CHECK (kind IN ('manual', 'reminder'));
CREATE UNIQUE INDEX IF NOT EXISTS onboarding_email_round_per_seat
  ON onboarding_email (enrolment_id, round)
  WHERE status NOT IN ('failed', 'bounced');
CREATE UNIQUE INDEX IF NOT EXISTS onboarding_email_round_per_address
  ON onboarding_email (class_id, email_hash, round) WHERE status <> 'failed';
CREATE UNIQUE INDEX IF NOT EXISTS onboarding_email_one_reminder
  ON onboarding_email (class_id, email_hash) WHERE kind = 'reminder';
DROP INDEX IF EXISTS onboarding_email_once_per_seat;
DROP INDEX IF EXISTS onboarding_email_once_per_address;
COMMIT;

SELECT
  (SELECT count(*) FROM information_schema.columns
    WHERE table_schema = current_schema()
      AND ((table_name = 'onboarding_email' AND column_name IN ('round', 'kind'))
        OR (table_name = 'onboarding_template' AND column_name = 'remind')))
    AS new_columns,
  (SELECT count(*) FROM pg_indexes
    WHERE schemaname = current_schema()
      AND indexname IN ('onboarding_email_round_per_seat',
                        'onboarding_email_round_per_address',
                        'onboarding_email_one_reminder'))
    AS new_indexes;
