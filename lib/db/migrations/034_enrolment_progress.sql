-- =============================================================================
-- LEAD CRM — migration 034
-- Adds enrolment.progress_pct: how far through the course the student is,
-- written by the LMS (Dr Lau's ERD, 14 Dec 2026: "LMS updates progress_pct").
--
-- Nullable: null means the LMS has not reported any progress. The LMS pushes it
-- with the signed event enrolment.progress (POST /api/webhooks/lms); the CRM
-- never computes it. Additive, no default, so no table rewrite. Re-running is
-- harmless.
-- Rollback:
--   ALTER TABLE enrolment DROP COLUMN IF EXISTS progress_updated_at;
--   ALTER TABLE enrolment DROP COLUMN IF EXISTS progress_pct;
-- =============================================================================

BEGIN;

ALTER TABLE enrolment
  ADD COLUMN IF NOT EXISTS progress_pct smallint
    CHECK (progress_pct BETWEEN 0 AND 100),
  ADD COLUMN IF NOT EXISTS progress_updated_at timestamptz;

COMMIT;
