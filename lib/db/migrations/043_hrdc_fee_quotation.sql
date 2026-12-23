-- =============================================================================
-- LEAD CRM — migration 043 (23 Dec 2026)
--   course.hrdc_fee_myr      what HRD Corp is charged per person, SST included.
--                            list_price_myr stays the normal (self-paid) rate.
--   class.hrdc_brochure_key  the brochure for the grant email. Each names its
--                            class's dates and venue, so it moves here from
--                            course.hrdc_brochure_key (042), now unused.
--   deal.hrdc_quote_id       the quotation in Bukku: its id, its number and the
--        hrdc_quote_number   link the customer can open. The PDF stays in
--        hrdc_quote_link     hrdc_document_key (009).
--
-- Fills in the HRDC fee of eight courses from the price list Zixuan gave on
-- 23 Dec 2026. Changes no other data. Re-running is safe: a fee staff already
-- typed stays. Run this just BEFORE the code that reads it is deployed.
-- Rollback: drop the five columns.
-- =============================================================================

BEGIN;

ALTER TABLE course
  ADD COLUMN IF NOT EXISTS hrdc_fee_myr numeric(12,2)
    CHECK (hrdc_fee_myr > 0);

ALTER TABLE class
  ADD COLUMN IF NOT EXISTS hrdc_brochure_key text;

ALTER TABLE deal
  ADD COLUMN IF NOT EXISTS hrdc_quote_id     bigint,
  ADD COLUMN IF NOT EXISTS hrdc_quote_number text,
  ADD COLUMN IF NOT EXISTS hrdc_quote_link   text;

WITH priced AS (
  UPDATE course c SET hrdc_fee_myr = v.fee
  FROM (VALUES
    ('lms-ai-vibe-coding',                             980.00),
    ('lms-claude-ai-mastery',                          980.00),
    ('gemini-antigravity-mastery',                     980.00),
    ('lms-ai-agents-foundation',                      3280.00),
    ('lms-ai-agentic-automation-certification',       3780.00),
    ('lms-professional-ai-engineering-certification', 3780.00),
    ('lms-ai-full-stack-building-certification',      3780.00),
    ('lms-ai-for-data-science-certification',         3780.00)
  ) AS v(code, fee)
  WHERE c.code = v.code AND c.hrdc_fee_myr IS NULL
  RETURNING c.id, c.hrdc_fee_myr
)
INSERT INTO audit_log (action, entity, entity_id, before, after)
SELECT 'update', 'course', id, '{"hrdc_fee_myr":null}'::jsonb,
       jsonb_build_object('hrdc_fee_myr', hrdc_fee_myr::text,
                          'source', 'migration_043')
FROM priced;

COMMIT;
