-- =============================================================================
-- 051_conversation_business_phone.sql (29 Dec 2026)
-- Which of OUR WhatsApp numbers a chat is on, so a second number (6054, on
-- WhatChimp) can sit beside 8388 (on WATI) in one Inbox. Someone who writes to
-- both gets two chats, and each reply goes out from the number they wrote to.
--
--   conversation.business_phone   digits only. Every chat so far is on 8388,
--     and code that does not name a number means 8388, so that is the default.
--     It is read for WhatsApp chats only; other channels carry it unused.
--   new unique rule               one chat per customer AND number of ours. The
--     old rule (one per customer) stays until 052: the code now live needs it.
--   an index for finding a WhatChimp message's file by its WhatsApp id.
--
-- Run it BEFORE the code goes live; the code now live works with it unchanged.
-- Safe to run again.
-- Rollback: only after 052's rollback (steps 1 to 3 there) and with the older
-- code live. The code that came with this file needs the column.
--   DROP INDEX conversation_thread_number_uq, integration_event_whatchimp_msg;
--   ALTER TABLE conversation DROP COLUMN business_phone;
-- =============================================================================
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE conversation
  ADD COLUMN IF NOT EXISTS business_phone text NOT NULL DEFAULT '60174508388'
    CHECK (business_phone ~ '^[0-9]{8,15}$');
CREATE UNIQUE INDEX IF NOT EXISTS conversation_thread_number_uq
  ON conversation (channel, external_thread_id, business_phone);
CREATE INDEX IF NOT EXISTS integration_event_whatchimp_msg
  ON integration_event ((payload->>'whatsappMessageId'))
  WHERE source = 'whatchimp';
COMMIT;

-- Check: other_number must be 0, new_indexes 2, old_rule 1.
SELECT
  (SELECT count(*) FROM conversation) AS chats,
  (SELECT count(*) FROM conversation WHERE business_phone <> '60174508388')
    AS other_number,
  (SELECT count(*) FROM pg_indexes
    WHERE schemaname = current_schema()
      AND indexname IN ('conversation_thread_number_uq',
                        'integration_event_whatchimp_msg')) AS new_indexes,
  (SELECT count(*) FROM pg_constraint
    WHERE conrelid = 'conversation'::regclass
      AND conname = 'conversation_channel_external_thread_id_key') AS old_rule;
