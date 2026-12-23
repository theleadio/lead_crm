-- =============================================================================
-- LEAD CRM — migration 038
-- "Remark" on an enrolment (Shawn, 22 Dec 2026): staff write and edit a short
-- remark for each sign-up on the class Roster. Free text, nothing reads it to
-- decide anything. NULL = no remark.
-- Rollback: ALTER TABLE enrolment DROP COLUMN remark;
-- Run this BEFORE the code that reads it is deployed. Re-running is safe.
-- =============================================================================
ALTER TABLE enrolment
  ADD COLUMN IF NOT EXISTS remark text;

DO $$ BEGIN
  ALTER TABLE enrolment ADD CONSTRAINT enrolment_remark_len_check
    CHECK (remark IS NULL OR char_length(remark) <= 500);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- =============================================================================
-- Hide duplicate cancelled classes from the Classes list (Shawn, 22 Dec 2026).
-- Only a cancelled class with NO sign-ups at all, that has a live (not
-- cancelled) twin with the same course, dates and language, is hidden. Other
-- cancelled classes (for example the 30 Dec test class) stay visible. Nothing
-- is deleted or changed except this flag; the live twins are not touched.
-- Rollback: UPDATE class SET hidden_in_list = false;
--           ALTER TABLE class DROP COLUMN hidden_in_list;
-- =============================================================================
ALTER TABLE class
  ADD COLUMN IF NOT EXISTS hidden_in_list boolean NOT NULL DEFAULT false;

UPDATE class k SET hidden_in_list = true
WHERE k.status = 'cancelled'
  AND NOT EXISTS (SELECT 1 FROM enrolment e WHERE e.class_id = k.id)
  AND EXISTS (
    SELECT 1 FROM class t
    WHERE t.id <> k.id AND t.status <> 'cancelled'
      AND t.course_id = k.course_id
      AND t.start_date = k.start_date AND t.end_date = k.end_date
      AND t.language = k.language);
