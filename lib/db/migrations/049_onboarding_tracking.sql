-- =============================================================================
-- 049_onboarding_tracking.sql (28 Dec 2026)
-- When each class onboarding email was delivered, opened and clicked, filled by
-- Resend's webhook (lib/sales/email/events.ts) and shown per student on the
-- class page's Onboarding tab. Times only; no address, no link.
-- Only events that arrive after this runs are kept: earlier sends stay "Sent".
-- The code works before and after it, so run it any time. Safe to run again.
-- Needs 048. Rollback: ALTER TABLE onboarding_email
--   DROP COLUMN delivered_at, DROP COLUMN opened_at, DROP COLUMN clicked_at;
-- =============================================================================
ALTER TABLE onboarding_email
  ADD COLUMN IF NOT EXISTS delivered_at timestamptz,
  ADD COLUMN IF NOT EXISTS opened_at    timestamptz,
  ADD COLUMN IF NOT EXISTS clicked_at   timestamptz;

SELECT count(*) AS tracking_columns, 3 AS expected
FROM information_schema.columns
WHERE table_schema = current_schema() AND table_name = 'onboarding_email'
  AND column_name IN ('delivered_at', 'opened_at', 'clicked_at');
