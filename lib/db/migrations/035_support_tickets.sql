-- =============================================================================
-- LEAD CRM — migration 035
-- Student support tickets on the website: certificate requests and login or
-- access problems. They are enquiries (migration 019 already gives them a
-- number such as E-000123, a team, a deadline and the waiting_customer
-- status), so this adds only:
--   - two categories: certificate_request (Operations) and login_access (Tech)
--   - enquiry.class_id and enquiry.enrolment_id, so staff opening a
--     certificate request see the student's class, completion status and
--     certificate number without searching.
-- The name for the certificate, the details and any receipt or letter stay in
-- the conversation message (free text, erasable), not in new columns.
--
-- Teams are a starting point, changed in Settings. Re-running is harmless.
-- =============================================================================

BEGIN;

INSERT INTO enquiry_category (code, label_en, label_zh, team_id, keywords, position)
SELECT c.code, c.label_en, c.label_zh, t.id, c.keywords, c.position
FROM (VALUES
  ('certificate_request', 'Certificate request', '证书申请', 'operations',
     ARRAY['certificate','cert','证书'], 85),
  ('login_access',        'Login or access',     '登录/访问', 'tech',
     ARRAY['login','log in','password','access','cannot sign in','登录','密码'], 86)
) AS c(code, label_en, label_zh, team_code, keywords, position)
JOIN team t ON t.code = c.team_code
ON CONFLICT (code) DO NOTHING;

ALTER TABLE enquiry
  ADD COLUMN IF NOT EXISTS class_id uuid REFERENCES class(id),
  ADD COLUMN IF NOT EXISTS enrolment_id uuid REFERENCES enrolment(id);

CREATE INDEX IF NOT EXISTS enquiry_enrolment_idx ON enquiry (enrolment_id)
  WHERE enrolment_id IS NOT NULL;

COMMIT;
