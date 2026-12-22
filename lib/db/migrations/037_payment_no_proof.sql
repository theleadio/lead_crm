-- =============================================================================
-- LEAD CRM — migration 037 (22 Dec 2026)
-- Lets staff record a manual payment with NO proof file when the sign-up sheet
-- says the person paid but no slip exists in the CRM. Such rows carry
-- payment.entry_source = 'sheet_no_proof' so they can be listed and undone as a
-- group (docs/no-proof-payments.md). A manual payment still needs a reference;
-- it needs a proof file unless it is marked 'sheet_no_proof'.
--
-- Adds one nullable column and replaces one CHECK. No existing row changes.
-- Re-running is harmless.
-- =============================================================================

BEGIN;

ALTER TABLE payment ADD COLUMN IF NOT EXISTS entry_source text;
ALTER TABLE payment DROP CONSTRAINT IF EXISTS payment_entry_source_check;
ALTER TABLE payment ADD CONSTRAINT payment_entry_source_check
  CHECK (entry_source IS NULL OR entry_source IN ('sheet_no_proof'));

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

ALTER TABLE payment DROP CONSTRAINT IF EXISTS payment_manual_needs_proof_check;
ALTER TABLE payment ADD CONSTRAINT payment_manual_needs_proof_check
  CHECK (method NOT IN ('bank_transfer','hrdc','invoice')
         OR (reference_no IS NOT NULL
             AND (proof_file_key IS NOT NULL OR entry_source = 'sheet_no_proof')));

COMMIT;
