-- The Bukku invoice's number and customer link, so staff can open it from the
-- Payments screen (lib/payments/bukku.ts). Needs 044_bukku_sync first. Safe to
-- run twice. Run BEFORE the Bukku settings are added to the website.
ALTER TABLE payment_bukku ADD COLUMN IF NOT EXISTS bukku_number text;
ALTER TABLE payment_bukku ADD COLUMN IF NOT EXISTS bukku_link text;
