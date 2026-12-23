-- Tests for migration 043. Run after 001-043. Rolled back.
BEGIN;
CREATE TEMP TABLE results (name text, ok boolean);
CREATE FUNCTION pg_temp.check(test_name text, cond boolean) RETURNS void LANGUAGE sql AS $$
  INSERT INTO results VALUES (test_name, coalesce(cond, false));
$$;

-- True when the database took this fee.
CREATE FUNCTION pg_temp.takes(p_code text, p_fee numeric) RETURNS boolean
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO course (code, name_en, track, duration_days, hrdc_fee_myr)
  VALUES (p_code, p_code, 'workshop', 1, p_fee);
  RETURN true;
EXCEPTION WHEN check_violation THEN
  RETURN false;
END $$;

SELECT pg_temp.check('a fee is kept', pg_temp.takes('043-A', 3780.00));
SELECT pg_temp.check('no fee is fine', pg_temp.takes('043-B', NULL));
SELECT pg_temp.check('a zero fee is refused', NOT pg_temp.takes('043-C', 0));
SELECT pg_temp.check('a negative fee is refused', NOT pg_temp.takes('043-D', -1));
SELECT pg_temp.check('a class keeps its own brochure', EXISTS (
  SELECT 1 FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'class'
    AND column_name = 'hrdc_brochure_key'));
SELECT pg_temp.check('the quotation columns exist', (
  SELECT count(*) = 3 FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'deal'
    AND column_name IN ('hrdc_quote_id', 'hrdc_quote_number', 'hrdc_quote_link')));

SELECT name, CASE WHEN ok THEN 'pass' ELSE 'FAIL' END AS result FROM results ORDER BY ok, name;
SELECT count(*) FILTER (WHERE ok) || ' passed, ' || count(*) FILTER (WHERE NOT ok) || ' failed' AS summary FROM results;
ROLLBACK;
