-- 055_company_quotation.sql (30 Dec 2026)
-- A company (no HRDC) asks for a quotation; staff check it and send it; the
-- company pays later from its own link. One row per request.
-- Run BEFORE the quotation pages go live. Safe to run twice.
CREATE TABLE IF NOT EXISTS company_quotation (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  version         integer NOT NULL DEFAULT 1,
  -- The customer's private link. Unguessable.
  token           text NOT NULL UNIQUE,
  idempotency_key text NOT NULL UNIQUE,
  status          text NOT NULL DEFAULT 'requested'
                    CHECK (status IN ('requested','sending','sent','slip_received','paid','void')),
  class_id        uuid NOT NULL REFERENCES class(id),
  deal_id         uuid NOT NULL REFERENCES deal(id),
  contact_id      uuid NOT NULL REFERENCES person(id),
  company_id      uuid NOT NULL REFERENCES company(id),
  billing         jsonb NOT NULL,
  -- As typed on the request: the CRM's person record may hold other details.
  contact         jsonb NOT NULL,
  pax             integer NOT NULL CHECK (pax BETWEEN 1 AND 1000),
  -- What the customer pays. Changes only when a quotation is really sent.
  unit_price_myr  numeric(12,2) NOT NULL CHECK (unit_price_myr > 0),
  sent_number     text,
  sent_link       text,
  sent_at         timestamptz,
  sent_by         uuid REFERENCES app_user(id),
  -- The last quotation made in Bukku (it may not have been emailed yet).
  bukku_quote_id     bigint,
  bukku_quote_number text,
  bukku_quote_link   text,
  bukku_quote_unit_myr numeric(12,2),
  attendees       jsonb,
  enrolment_ids   uuid[] NOT NULL DEFAULT '{}',
  slip_key        text,
  slip_at         timestamptz
);
CREATE INDEX IF NOT EXISTS company_quotation_status_idx ON company_quotation (status, created_at DESC);
ALTER TABLE company_quotation ENABLE ROW LEVEL SECURITY;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON company_quotation FROM %I', r);
    END IF;
  END LOOP;
END $$;

SELECT count(*) AS quotation_tables, 1 AS expected
FROM information_schema.tables
WHERE table_schema = 'public' AND table_name = 'company_quotation';
