-- =============================================================================
-- LEAD CRM — migration 038 (22 Dec 2026)
-- Two fields for the class roster:
--   person.ic_number  the person's IC or passport number, as typed.
--   enrolment.remark  a staff note on one seat ("can't come, wants new dates").
-- erase_person() is 019's body plus these two columns, so a PDPA erase clears
-- them. merge_person() is unchanged: the app carries the IC number over.
--
-- Nothing is backfilled. Re-running is safe.
-- Run this BEFORE the code that reads it is deployed.
-- Rollback: re-run erase_person() from 019, then
--   ALTER TABLE person DROP COLUMN ic_number;
--   ALTER TABLE enrolment DROP COLUMN remark;
-- =============================================================================

BEGIN;

ALTER TABLE person ADD COLUMN IF NOT EXISTS ic_number text;
ALTER TABLE enrolment ADD COLUMN IF NOT EXISTS remark text;

CREATE OR REPLACE FUNCTION erase_person(p_person uuid, p_actor uuid, p_reason text)
RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  v_row person%ROWTYPE;
  v_ids uuid[];
BEGIN
  IF p_actor IS NULL OR coalesce(btrim(p_reason), '') = '' THEN
    RAISE EXCEPTION 'erase_blocked: actor and reason are required';
  END IF;

  SELECT * INTO v_row FROM person WHERE id = p_person FOR UPDATE;
  IF v_row.id IS NULL THEN
    RAISE EXCEPTION 'erase_blocked: person not found';
  END IF;
  IF v_row.erased_at IS NOT NULL THEN
    RAISE EXCEPTION 'erase_blocked: already erased';
  END IF;
  IF v_row.merged_into_id IS NOT NULL THEN
    RAISE EXCEPTION 'erase_blocked: this record was merged; erase the kept person instead';
  END IF;

  -- This person plus every record merged into them (merges never chain).
  v_ids := ARRAY(SELECT id FROM person WHERE id = p_person OR merged_into_id = p_person);
  PERFORM 1 FROM person WHERE id = ANY(v_ids) ORDER BY id FOR UPDATE;

  UPDATE person SET
    full_name           = 'Erased person',
    preferred_name      = NULL,
    email               = NULL,
    phone               = NULL,
    phone_e164          = NULL,
    whatsapp_e164       = NULL,
    job_title           = NULL,
    ic_number           = NULL, -- 038
    notes               = NULL,
    wati_contact_id     = NULL,
    stripe_customer_id  = NULL,
    company_name_given  = NULL,
    needs_review        = false,
    needs_review_reason = NULL,
    erased_at           = now(),
    deleted_at          = coalesce(deleted_at, now())
  WHERE id = ANY(v_ids);

  UPDATE enrolment SET remark = NULL WHERE person_id = ANY(v_ids); -- 038
  UPDATE message_log SET body = NULL WHERE person_id = ANY(v_ids);
  UPDATE enquiry     SET summary = NULL, resolution = NULL, subject = NULL WHERE person_id = ANY(v_ids); -- 019: subject
  -- 019: inbox text, attachment paths and enquiry notes.
  UPDATE conversation_message SET body = NULL, attachment_paths = '{}' WHERE person_id = ANY(v_ids);
  UPDATE enquiry_event SET note = NULL
  WHERE note IS NOT NULL
    AND enquiry_id IN (SELECT id FROM enquiry WHERE person_id = ANY(v_ids));
  UPDATE task        SET notes = NULL WHERE person_id = ANY(v_ids) OR related_person_id = ANY(v_ids);
  UPDATE company_membership SET job_title = NULL WHERE person_id = ANY(v_ids);
  DELETE FROM person_tag WHERE person_id = ANY(v_ids);

  INSERT INTO audit_log (user_id, action, entity, entity_id, before, after, created_by)
  VALUES (p_actor, 'erase', 'person', p_person, NULL,
          jsonb_build_object('reason', p_reason, 'merged_records_erased', cardinality(v_ids) - 1),
          p_actor);
END $$;


REVOKE EXECUTE ON FUNCTION erase_person(uuid, uuid, text) FROM PUBLIC;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE EXECUTE ON FUNCTION erase_person(uuid, uuid, text) FROM %I', r);
    END IF;
  END LOOP;
END $$;

COMMIT;
