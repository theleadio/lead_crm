-- =============================================================================
-- LEAD CRM — migration 031
-- "HRDC submitted" tick on an enrolment (Daphne and Dr Lau, 11 Dec 2026).
--
-- A pending person whose company has submitted HRDC is shown as "HRDC reserved"
-- on the seat bar, apart from everyone else who is only pending payment. The
-- seat rule is unchanged: a payment_pending seat already holds a seat
-- (class_seats_taken, migration 006), so nothing here can oversell.
-- Staff set the tick on the enrolment page. Default false; re-running is safe.
-- Rollback: ALTER TABLE enrolment DROP COLUMN hrdc_submitted;
-- Run this BEFORE the code that reads it is deployed.
-- =============================================================================
ALTER TABLE enrolment
  ADD COLUMN IF NOT EXISTS hrdc_submitted boolean NOT NULL DEFAULT false;
