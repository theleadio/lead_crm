-- =============================================================================
-- 052_drop_one_chat_per_customer.sql (29 Dec 2026)
-- Drops the old "one chat per customer" rule, replaced by 051's "one chat per
-- customer and number of ours".
--
-- Run it only AFTER the code that came with 051 is live. Earlier code saves
-- WhatsApp messages against the old rule: without it, every new WATI message
-- fails to save. Turn the WhatChimp webhook on only after this.
-- Stops with an error if 051 has not run. Safe to run again.
-- Rollback (before going back to older code): only possible while nobody has
-- a chat on both numbers:
--   ALTER TABLE conversation ADD CONSTRAINT
--     conversation_channel_external_thread_id_key
--     UNIQUE (channel, external_thread_id);
-- =============================================================================
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $$
BEGIN
  IF to_regclass('conversation_thread_number_uq') IS NULL THEN
    RAISE EXCEPTION '052: run 051 first';
  END IF;
END $$;
ALTER TABLE conversation
  DROP CONSTRAINT IF EXISTS conversation_channel_external_thread_id_key;
COMMIT;

-- Check: old_rule must be 0, new_rule 1.
SELECT
  (SELECT count(*) FROM pg_constraint
    WHERE conrelid = 'conversation'::regclass
      AND conname = 'conversation_channel_external_thread_id_key') AS old_rule,
  (SELECT count(*) FROM pg_indexes
    WHERE schemaname = current_schema()
      AND indexname = 'conversation_thread_number_uq') AS new_rule;
