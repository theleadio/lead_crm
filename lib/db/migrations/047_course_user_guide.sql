-- =============================================================================
-- 047_course_user_guide.sql (24 Dec 2026)
-- course.hrdc_user_guide_key: the HRDC user guide PDF sent with the grant email.
-- One per course, because it names that course's title and code at HRD Corp.
-- course.hrdc_user_guide_name: its file name as uploaded, which the email keeps.
-- Run it before the code that reads it, or deal pages fail. Safe to run again.
-- Rollback: ALTER TABLE course DROP COLUMN hrdc_user_guide_key,
--                              DROP COLUMN hrdc_user_guide_name;
-- =============================================================================
ALTER TABLE course
  ADD COLUMN IF NOT EXISTS hrdc_user_guide_key  text,
  ADD COLUMN IF NOT EXISTS hrdc_user_guide_name text;
