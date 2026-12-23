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
-- Also (22 Dec 2026, Shawn): a payment staff enter by hand (bank transfer,
-- HRDC, invoice) no longer needs a proof file. It still needs a reference.
-- A manual payment with no proof_file_key shows as "No proof" and the slip
-- can be added later. Stripe payments are unchanged.
-- Rollback: ALTER TABLE enrolment DROP COLUMN sheet_payment; and re-add the
-- old CHECK (method NOT IN ('bank_transfer','hrdc','invoice') OR
-- (reference_no IS NOT NULL AND proof_file_key IS NOT NULL)) once every
-- manual payment has a proof.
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

-- Drop the 001 CHECK "manual methods need reference_no and proof_file_key"
-- whatever its generated name, then add the relaxed one by name.
DO $$
DECLARE c text;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'payment'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%proof_file_key IS NOT NULL%'
  LOOP
    EXECUTE format('ALTER TABLE payment DROP CONSTRAINT %I', c);
  END LOOP;
END $$;

ALTER TABLE payment DROP CONSTRAINT IF EXISTS payment_manual_needs_reference_check;
ALTER TABLE payment ADD CONSTRAINT payment_manual_needs_reference_check
  CHECK (method NOT IN ('bank_transfer','hrdc','invoice')
         OR reference_no IS NOT NULL);
