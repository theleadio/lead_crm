-- =============================================================================
-- LEAD CRM — migration 037
-- "Payment per the sign-up sheet" on an enrolment (Shawn, 22 Dec 2026).
--
-- Confirmed sign-ups from the Google Sheet have no payment record, so the
-- enrolment page said "Not paid yet". This column holds what the sheet says
-- about the money. It is NOT a payment: no revenue, no proof, no event. Real
-- Stripe / finance payments, once they exist, take over on the page.
-- Values: card (paid by card per sheet), paid (paid, method not stated),
-- hrdc_approved (HRDC grant approved, payment not recorded),
-- hrdc_quoted (quotation sent, not approved). NULL = sheet says nothing.
-- Rollback: ALTER TABLE enrolment DROP COLUMN sheet_payment;
-- Run this BEFORE the code that reads it is deployed. Re-running is safe.
-- =============================================================================
ALTER TABLE enrolment
  ADD COLUMN IF NOT EXISTS sheet_payment text;

DO $$ BEGIN
  ALTER TABLE enrolment ADD CONSTRAINT enrolment_sheet_payment_check
    CHECK (sheet_payment IS NULL OR sheet_payment IN
      ('card', 'paid', 'hrdc_approved', 'hrdc_quoted'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
