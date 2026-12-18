-- lead_sales migration 013: email stats (delivered, opened, clicked, bounced).
--
-- resend_id:   Resend's id for each marketing email, kept when the batch is
--              sent, so Resend's delivery events can be matched to a person.
--              Emails sent before this migration have none (no stats).
-- email_event: one row per event Resend reports (webhook /api/webhooks/resend).
--              svix_id is Resend's unique id for the delivery, so a retried
--              webhook never counts twice.
-- Open and click tracking must be switched on for the sending domain at
-- Resend, or only delivered / bounced / complained arrive.

ALTER TABLE sales.email_send
  ADD COLUMN IF NOT EXISTS resend_id text;
CREATE UNIQUE INDEX IF NOT EXISTS email_send_resend_id
  ON sales.email_send (resend_id) WHERE resend_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS sales.email_event (
  svix_id     text PRIMARY KEY,
  send_id     bigint NOT NULL REFERENCES sales.email_send(id) ON DELETE CASCADE,
  type        text NOT NULL
                CHECK (type IN ('delivered', 'opened', 'clicked',
                                'bounced', 'complained')),
  occurred_at timestamptz NOT NULL,
  -- The link that was clicked (clicks only).
  link        text CHECK (link IS NULL OR length(link) <= 2000)
);
CREATE INDEX IF NOT EXISTS email_event_send ON sales.email_event (send_id, type);
