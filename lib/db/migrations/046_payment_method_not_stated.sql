-- =============================================================================
-- LEAD CRM — migration 045
-- Payment method "not_stated" (24 Dec 2026): for a payment the sign-up sheet
-- shows as paid but never says how (bank, Stripe, invoice). Used only by a
-- reviewed SQL file, never picked by staff (not in MANUAL_PAYMENT_METHODS).
-- No reference or proof is needed. Not sent to Bukku unless BUKKU_METHODS names it.
-- Run this BEFORE the code and BEFORE the file that records those payments.
-- Rollback: delete or change those payments first, then restore the old list:
--   ALTER TABLE payment DROP CONSTRAINT payment_method_check;
--   ALTER TABLE payment ADD CONSTRAINT payment_method_check CHECK (method IN
--     ('stripe_card','stripe_fpx','bank_transfer','hrdc','invoice'));
-- =============================================================================
DO $$
DECLARE c text;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'payment'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%stripe_card%' AND pg_get_constraintdef(oid) LIKE '%bank_transfer%'
      AND pg_get_constraintdef(oid) NOT LIKE '%match_status%' AND pg_get_constraintdef(oid) NOT LIKE '%reference_no%'
  LOOP
    EXECUTE format('ALTER TABLE payment DROP CONSTRAINT %I', c);
  END LOOP;
END $$;
ALTER TABLE payment DROP CONSTRAINT IF EXISTS payment_method_check;
ALTER TABLE payment ADD CONSTRAINT payment_method_check CHECK (method IN
  ('stripe_card','stripe_fpx','bank_transfer','hrdc','invoice','not_stated'));
