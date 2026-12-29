-- =============================================================================
-- 052_drop_one_chat_per_customer.sql (29 Dec 2026)
-- Drops the old "one chat per customer" rule, replaced by 051's "one chat per
-- customer and number of ours".
--
-- Run it only AFTER the code that came with 051 is live. Earlier code saves
-- WhatsApp messages against the old rule: without it, every new WATI message
-- fails to save. Turn the WhatChimp webhook on only after this.
-- Before running it: no "wati" or "sales-jobs" run on GitHub from before the
-- deploy is still going, and nobody starts one from an older branch.
-- Stops with an error if 051 has not run. Safe to run again.
--
-- ROLLBACK. Never press Rollback in Netlify on its own after this has run: the
-- older code can't save WATI messages without the old rule. In this order:
--   1. Turn the CRM's webhook off in WhatChimp, and disable the "wati" workflow
--      on GitHub (Actions): it still saves 6054 events that are waiting.
--   2. Run this. It renames the 6054 chats, so a customer with a chat on both
--      numbers doesn't stop the old rule, and the older code can't answer a
--      6054 chat from 8388:
--        BEGIN;
--        UPDATE conversation SET external_thread_id = external_thread_id || ':6054'
--          WHERE channel = 'whatsapp' AND business_phone = '601125536054'
--            AND external_thread_id NOT LIKE '%:6054';
--        ALTER TABLE conversation ADD CONSTRAINT
--          conversation_channel_external_thread_id_key
--          UNIQUE (channel, external_thread_id);
--        COMMIT;
--   3. Put the older code live AND on main (a revert merged to main): GitHub's
--      jobs run main, which a rollback in Netlify does not change.
--   4. Run step 2's UPDATE once more, then enable the "wati" workflow.
--   5. Only then, if wanted, 051's rollback.
-- To go forward again: 051 (if it was rolled back), new code live, this file,
-- then this, which also gives the chats their number back, and the webhook on:
--   UPDATE conversation
--     SET business_phone = '601125536054',
--         external_thread_id = replace(external_thread_id, ':6054', '')
--     WHERE channel = 'whatsapp' AND external_thread_id LIKE '%:6054';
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
