-- =============================================================================
-- 048_class_onboarding.sql (28 Dec 2026)
-- Class onboarding emails, sent by staff from the class page
-- (lib/classes/onboarding.ts).
--   onboarding_template  the wording, one per class
--   onboarding_send      one press of Send: the wording that went out
--   onboarding_email     one student in one send. No address or name is kept
--                        here (PDPA erase stays complete): only a hash of the
--                        address, so one address gets one email per class.
-- Sending is off until a super_admin switches it on (app_setting
-- 'onboarding_email'). Run it before the code that reads it, or the class
-- page's Onboarding tab says the database update is missing. Safe to run again.
-- Rollback: DROP TABLE onboarding_email, onboarding_send, onboarding_template;
-- =============================================================================
CREATE TABLE IF NOT EXISTS onboarding_template (
  class_id    uuid PRIMARY KEY REFERENCES class(id),
  subject     text NOT NULL,
  body        text NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  uuid REFERENCES app_user(id)
);
CREATE TABLE IF NOT EXISTS onboarding_send (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  class_id    uuid NOT NULL REFERENCES class(id),
  subject     text NOT NULL,
  body        text NOT NULL,
  sent_by     uuid REFERENCES app_user(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS onboarding_email (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  send_id       uuid NOT NULL REFERENCES onboarding_send(id),
  class_id      uuid NOT NULL REFERENCES class(id),
  enrolment_id  uuid NOT NULL REFERENCES enrolment(id),
  person_id     uuid NOT NULL REFERENCES person(id),
  email_hash    text NOT NULL,
  -- sending: asked Resend, no answer yet (or none ever came). sent. failed:
  -- Resend refused, so it may be sent again. bounced: the address didn't take
  -- it (Resend's webhook), so only a corrected address can be sent to.
  status        text NOT NULL
                CHECK (status IN ('sending', 'sent', 'failed', 'bounced')),
  error         text,
  resend_id     text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  sent_at       timestamptz
);
-- Never twice: per seat, and per address in one class.
CREATE UNIQUE INDEX IF NOT EXISTS onboarding_email_once_per_seat
  ON onboarding_email (enrolment_id) WHERE status NOT IN ('failed', 'bounced');
CREATE INDEX IF NOT EXISTS onboarding_email_resend_id
  ON onboarding_email (resend_id);
CREATE UNIQUE INDEX IF NOT EXISTS onboarding_email_once_per_address
  ON onboarding_email (class_id, email_hash) WHERE status <> 'failed';
ALTER TABLE onboarding_template ENABLE ROW LEVEL SECURITY;
ALTER TABLE onboarding_send ENABLE ROW LEVEL SECURITY;
ALTER TABLE onboarding_email ENABLE ROW LEVEL SECURITY;
