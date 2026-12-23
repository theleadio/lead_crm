-- Tests for migration 039. Run after 001-039. Rolled back.
BEGIN;
CREATE TEMP TABLE results (name text, ok boolean);
CREATE FUNCTION pg_temp.check(test_name text, cond boolean) RETURNS void LANGUAGE sql AS $$
  INSERT INTO results VALUES (test_name, coalesce(cond, false));
$$;

INSERT INTO person (id, full_name, email) VALUES
  ('00000000-0000-0000-0000-0000000039a1', '039 Person', '039-person@lead.test');
INSERT INTO company (id, legal_name) VALUES
  ('00000000-0000-0000-0000-0000000039c1', '039 Company');

-- Tries one deal; true when the database took it.
CREATE FUNCTION pg_temp.takes(p_pipeline text, p_stage text, p_company boolean) RETURNS boolean
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO deal (pipeline, stage, person_id, company_id, headcount, funding_type)
  VALUES (p_pipeline, p_stage, '00000000-0000-0000-0000-0000000039a1',
          CASE WHEN p_company THEN '00000000-0000-0000-0000-0000000039c1'::uuid END, 5, 'hrdc');
  RETURN true;
EXCEPTION WHEN check_violation THEN
  RETURN false;
END $$;

SELECT pg_temp.check('HRDC board takes ' || s, pg_temp.takes('corporate', s, true))
  FROM unnest(ARRAY['new','quotation_sent','approved','claim']) s;
SELECT pg_temp.check('HRDC board refuses old stage ' || s, NOT pg_temp.takes('corporate', s, true))
  FROM unnest(ARRAY['discovery','proposal_sent','funding']) s;
SELECT pg_temp.check(s || ' without a company is refused', NOT pg_temp.takes('corporate', s, false))
  FROM unnest(ARRAY['approved','claim']) s;
SELECT pg_temp.check(s || ' without a company is fine', pg_temp.takes('corporate', s, false))
  FROM unnest(ARRAY['new','quotation_sent']) s;
SELECT pg_temp.check('individual still takes engaged', pg_temp.takes('individual', 'engaged', false));
SELECT pg_temp.check('individual refuses quotation_sent', NOT pg_temp.takes('individual', 'quotation_sent', true));

SELECT pg_temp.check('the new columns exist', (
  SELECT count(*) = 8 FROM information_schema.columns
  WHERE table_schema = 'public' AND (table_name, column_name) IN (
    ('deal','hrdc_jd14_at'), ('deal','hrdc_jd14_by'), ('deal','hrdc_claimed_at'),
    ('deal','hrdc_claimed_by'), ('deal','hrdc_email_sent_at'), ('deal','hrdc_request'),
    ('course','hrdc_programme_code'), ('course','hrdc_brochure_key'))));

SELECT CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END AS result, name FROM results;
SELECT count(*) FILTER (WHERE ok) || ' passed, ' || count(*) FILTER (WHERE NOT ok) || ' failed' AS summary FROM results;
ROLLBACK;
