-- 051_company_checkout_billing.sql (29 Dec 2026)
-- A company that pays on the checkout page gives the details its e-invoice
-- needs. One row per order, on the seat that carries the payment.
-- Run this BEFORE the new checkout page goes live. Safe to run twice.
CREATE TABLE IF NOT EXISTS enrolment_billing (
  enrolment_id    uuid PRIMARY KEY REFERENCES enrolment(id),
  company_id      uuid REFERENCES company(id),
  company_name    text NOT NULL,
  registration_no text NOT NULL,
  tin             text NOT NULL,
  sst_no          text,
  street          text NOT NULL,
  postcode        text NOT NULL,
  city            text NOT NULL,
  state           text NOT NULL,
  billing_email   text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE enrolment_billing ENABLE ROW LEVEL SECURITY;

-- The Bukku contact made for a company (lib/payments/bukku.ts), one per TIN.
CREATE TABLE IF NOT EXISTS bukku_company_contact (
  tin              text PRIMARY KEY,
  bukku_contact_id integer NOT NULL,
  contact_code     text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE bukku_company_contact ENABLE ROW LEVEL SECURITY;

SELECT count(*) AS billing_tables, 2 AS expected
FROM information_schema.tables
WHERE table_schema = 'public' AND table_name IN ('enrolment_billing', 'bukku_company_contact');
