-- Bukku (accounting) sync: which CRM person is which Bukku contact, and which
-- CRM payment became which Bukku cash invoice (lib/payments/bukku.ts).
-- bukku_contact: one Bukku contact per person, made once.
-- payment_bukku: one row per payment, taken BEFORE any request, so a payment
-- is never sent twice. 'held' = staff must look (reason is a short code, no
-- personal data): the payment is not sent until the cause is fixed.
CREATE TABLE IF NOT EXISTS bukku_contact (
  person_id        uuid PRIMARY KEY REFERENCES person(id),
  bukku_contact_id integer NOT NULL,
  contact_code     text NOT NULL UNIQUE,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS payment_bukku (
  payment_id       uuid PRIMARY KEY REFERENCES payment(id),
  status           text NOT NULL CHECK (status IN ('sending', 'sent', 'failed', 'held')),
  attempts         integer NOT NULL DEFAULT 1,
  bukku_invoice_id integer,
  held_reason      text,
  http_status      integer,
  updated_at       timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE bukku_contact ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_bukku ENABLE ROW LEVEL SECURITY;
