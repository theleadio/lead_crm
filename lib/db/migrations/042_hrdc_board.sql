-- =============================================================================
-- LEAD CRM — migration 042 (22 Dec 2026)
-- The Corporate board becomes the HRDC board.
--   deal.stage     corporate deals use new, quotation_sent, approved, claim, won,
--                  lost
--                  (discovery, proposal_sent and funding go).
--   deal           hrdc_jd14_at / _by, hrdc_claimed_at / _by: the JD14 and claim
--                  ticks; hrdc_email_sent_at: when the grant email last went out.
--                  hrdc_request: company and participants from the website's
--                  HRDC form, until Finance checks and saves them. It holds IC
--                  numbers; the app removes each person as they are saved.
--   course         hrdc_programme_code: HRD Corp's code for the course;
--                  hrdc_brochure_key: the brochure sent with the grant email.
-- The quotation uses deal.hrdc_document_key (009).
--
-- Fills in HRD Corp's code on five courses.
-- Moves data: open HRDC deals in New on the Individual board go to the HRDC
-- board. On 22 Dec that is one deal; production has no corporate deals.
-- Re-running is safe. Run this just BEFORE the code that reads it is deployed.
-- Rollback: put corporate deals back in new/lost/won, restore both CHECKs from
-- 001, then drop the eight columns.
-- =============================================================================

BEGIN;

-- 001 gave the two stage CHECKs no name, so they are found by what they say.
DO $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'deal'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%discovery%'
  LOOP
    EXECUTE format('ALTER TABLE deal DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE deal DROP CONSTRAINT IF EXISTS deal_stage_pipeline_check;
ALTER TABLE deal DROP CONSTRAINT IF EXISTS deal_hrdc_fields_check;

UPDATE deal
SET stage = CASE stage WHEN 'discovery' THEN 'new' ELSE 'quotation_sent' END
WHERE pipeline = 'corporate' AND stage IN ('discovery', 'proposal_sent', 'funding');

WITH moved AS (
  UPDATE deal SET pipeline = 'corporate'
  WHERE pipeline = 'individual' AND funding_type = 'hrdc' AND stage = 'new'
    AND deleted_at IS NULL
  RETURNING id
)
INSERT INTO audit_log (action, entity, entity_id, before, after)
SELECT 'update', 'deal', id, '{"pipeline":"individual"}'::jsonb,
       '{"pipeline":"corporate","source":"migration_039"}'::jsonb
FROM moved;

-- Stage must belong to the deal's pipeline (Spec 12.5).
ALTER TABLE deal ADD CONSTRAINT deal_stage_pipeline_check CHECK (
  (pipeline = 'individual' AND stage IN ('new','engaged','qualified','checkout_sent','won','lost')) OR
  (pipeline = 'corporate'  AND stage IN ('new','quotation_sent','approved','claim','won','lost')));

-- From Grant approved on, an HRDC deal needs company, headcount and funding type.
ALTER TABLE deal ADD CONSTRAINT deal_hrdc_fields_check CHECK (
  pipeline <> 'corporate' OR stage IN ('new','quotation_sent','lost')
  OR (company_id IS NOT NULL AND headcount IS NOT NULL AND funding_type IS NOT NULL));

ALTER TABLE deal
  ADD COLUMN IF NOT EXISTS hrdc_jd14_at       timestamptz,
  ADD COLUMN IF NOT EXISTS hrdc_jd14_by       uuid REFERENCES app_user(id),
  ADD COLUMN IF NOT EXISTS hrdc_claimed_at    timestamptz,
  ADD COLUMN IF NOT EXISTS hrdc_claimed_by    uuid REFERENCES app_user(id),
  ADD COLUMN IF NOT EXISTS hrdc_email_sent_at timestamptz,
  ADD COLUMN IF NOT EXISTS hrdc_request       jsonb;

ALTER TABLE course
  ADD COLUMN IF NOT EXISTS hrdc_programme_code text,
  ADD COLUMN IF NOT EXISTS hrdc_brochure_key   text;

-- HRD Corp's codes for the courses we run (Zixuan, 22 Dec 2026). A code staff
-- already typed stays. HRD Corp's AI Business Professional is our one-day
-- Claude AI Mastery.
WITH coded AS (
  UPDATE course c SET hrdc_programme_code = v.programme_code
  FROM (VALUES
    ('lms-ai-for-data-science-certification',         '10001793155'),
    ('lms-ai-agentic-automation-certification',       '10001792454'),
    ('lms-ai-full-stack-building-certification',      '10001796260'),
    ('lms-claude-ai-mastery',                         '10001793595'),
    ('lms-professional-ai-engineering-certification', '10001800254')
  ) AS v(code, programme_code)
  WHERE c.code = v.code AND c.hrdc_programme_code IS NULL
  RETURNING c.id, c.hrdc_programme_code
)
INSERT INTO audit_log (action, entity, entity_id, before, after)
SELECT 'update', 'course', id, '{"hrdc_programme_code":null}'::jsonb,
       jsonb_build_object('hrdc_programme_code', hrdc_programme_code,
                          'source', 'migration_039')
FROM coded;

COMMIT;
