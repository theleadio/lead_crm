-- Tests for migration 036. Run after 001-036. Rolled back.
BEGIN;
CREATE TEMP TABLE results (name text, ok boolean);
CREATE FUNCTION pg_temp.check(test_name text, cond boolean) RETURNS void LANGUAGE sql AS $$
  INSERT INTO results VALUES (test_name, coalesce(cond, false));
$$;

INSERT INTO app_user (id, email, full_name, role_code) VALUES
  ('00000000-0000-0000-0000-0000000036a1', '036-finance@lead.test', '036 Finance', 'finance');
SELECT pg_temp.check('finance is a valid role',
  (SELECT role_code = 'finance' FROM app_user WHERE id = '00000000-0000-0000-0000-0000000036a1'));

DO $$ BEGIN
  INSERT INTO app_user (email, full_name, role_code) VALUES ('036-bad@lead.test', '036 Bad', 'accounts');
  PERFORM pg_temp.check('an unknown role is still refused', false);
EXCEPTION WHEN check_violation THEN
  PERFORM pg_temp.check('an unknown role is still refused', true);
END $$;

SELECT CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END AS result, name FROM results;
SELECT count(*) FILTER (WHERE ok) || ' passed, ' || count(*) FILTER (WHERE NOT ok) || ' failed' AS summary FROM results;
ROLLBACK;
