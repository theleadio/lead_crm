-- =============================================================================
-- LEAD CRM — migration 032
-- Real sign-up date and source on an enrolment, and the Stripe receipt link on
-- a payment (11 Dec 2026).
--
-- Enrolments imported from the sign-up sheet all carry the import date in
-- created_at. signed_up_at holds the date the person really signed up and
-- signup_source where they came from ("facebook", "walk-in", ...). Both are
-- optional: screens fall back to the deal's first touchpoint, then created_at.
-- payment.receipt_url is Stripe's hosted receipt (charge.receipt_url), stored
-- by the webhook when it records a card/FPX payment.
-- Nothing is backfilled here. Re-running is safe.
-- Rollback:
--   ALTER TABLE enrolment DROP COLUMN signed_up_at, DROP COLUMN signup_source;
--   ALTER TABLE payment DROP COLUMN receipt_url;
-- Run this BEFORE the code that reads it is deployed.
-- =============================================================================
ALTER TABLE enrolment
  ADD COLUMN IF NOT EXISTS signed_up_at timestamptz,
  ADD COLUMN IF NOT EXISTS signup_source text;
ALTER TABLE payment ADD COLUMN IF NOT EXISTS receipt_url text;
