-- One row per payment handed to Bukku (via the finance webhook), so each payment
-- is sent only once (lib/payments/bukku.ts). 'sending' is written BEFORE the
-- request: if the process dies mid-request the row stays 'sending' and is never
-- sent again by itself (it could already be in finance's books); a person looks.
CREATE TABLE IF NOT EXISTS payment_bukku (
  payment_id  uuid PRIMARY KEY REFERENCES payment(id),
  status      text NOT NULL CHECK (status IN ('sending', 'sent', 'failed')),
  attempts    integer NOT NULL DEFAULT 1,
  http_status integer,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE payment_bukku ENABLE ROW LEVEL SECURITY;
