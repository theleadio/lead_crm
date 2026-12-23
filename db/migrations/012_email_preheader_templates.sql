-- lead_sales migration 012: email editor, third slice.
--
-- preheader:      the grey line inboxes show after the subject. Optional.
-- email_template: "save as my template": a campaign's blocks, subject and
--                 preheader kept for starting later campaigns. Shared by all
--                 staff who can edit email.

ALTER TABLE sales.email_campaign
  ADD COLUMN IF NOT EXISTS preheader text
    CHECK (preheader IS NULL OR length(preheader) <= 150);

CREATE TABLE IF NOT EXISTS sales.email_template (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  name       text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  subject    text NOT NULL DEFAULT '' CHECK (length(subject) <= 200),
  preheader  text CHECK (preheader IS NULL OR length(preheader) <= 150),
  blocks     jsonb NOT NULL CHECK (jsonb_typeof(blocks) = 'array')
);
