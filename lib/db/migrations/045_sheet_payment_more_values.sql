-- =============================================================================
-- 045_sheet_payment_more_values.sql (24 Dec 2026)
-- What the sign-up sheet says for past seats with no payment found, in words only
-- (no payment record, no revenue): refund, moved, invoice, not_marked, other_copy.
-- Widens the CHECK from migration 037. Safe to run before or after the code that reads it,
-- and safe to run again. Rollback: restore the 037 list after clearing these values.
-- =============================================================================
ALTER TABLE enrolment DROP CONSTRAINT IF EXISTS enrolment_sheet_payment_check;
ALTER TABLE enrolment ADD CONSTRAINT enrolment_sheet_payment_check
  CHECK (sheet_payment IS NULL OR sheet_payment IN
    ('card', 'paid', 'hrdc_approved', 'hrdc_quoted',
     'refund', 'moved', 'invoice', 'not_marked', 'other_copy'));
