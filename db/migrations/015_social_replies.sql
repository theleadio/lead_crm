-- lead_sales migration 015: keyword auto-replies to comments (test mode).
--
-- When a comment on LEAD's Facebook Page or Instagram contains a rule's
-- keyword, the Meta webhook sends that person ONE private message
-- (lib/sales/social/replies.ts). Nothing is sent until a rule is set to test,
-- and then only to the names in social_reply_tester. 'live' is reserved: the
-- code does not act on it yet.

CREATE TABLE IF NOT EXISTS sales.social_reply_rule (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  -- Any one of these in a comment starts the reply.
  keywords   text[] NOT NULL CHECK (cardinality(keywords) BETWEEN 1 AND 10),
  message    text NOT NULL CHECK (length(message) BETWEEN 1 AND 1000),
  channels   text[] NOT NULL
               CHECK (cardinality(channels) >= 1
                      AND channels <@ ARRAY['facebook', 'instagram']),
  mode       text NOT NULL DEFAULT 'off' CHECK (mode IN ('off', 'test', 'live'))
);

-- Instagram usernames or Facebook names, in small letters, without the @.
CREATE TABLE IF NOT EXISTS sales.social_reply_tester (
  name text PRIMARY KEY CHECK (length(name) BETWEEN 1 AND 100)
);

-- One row per message tried. Comments that match nothing are never stored.
CREATE TABLE IF NOT EXISTS sales.social_reply (
  channel        text NOT NULL CHECK (channel IN ('facebook', 'instagram')),
  comment_id     text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  rule_id        uuid REFERENCES sales.social_reply_rule(id) ON DELETE SET NULL,
  post_id        text NOT NULL,
  commenter_id   text NOT NULL,
  commenter_name text NOT NULL,
  -- sending: claimed. A row left here by a crash is not tried again, because
  -- the message may have gone out.
  status         text NOT NULL DEFAULT 'sending'
                   CHECK (status IN ('sending', 'sent', 'failed')),
  error          text,
  PRIMARY KEY (channel, comment_id),
  -- Writing "info" five times under one post still gets one message.
  UNIQUE (channel, post_id, commenter_id)
);
CREATE INDEX IF NOT EXISTS social_reply_recent
  ON sales.social_reply (created_at DESC);

-- Close the 3 new tables to Supabase's public API, the same rule migration 033
-- applied to the other tables. The CRM owns the tables and is not affected.
ALTER TABLE sales.social_reply_rule ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.social_reply_tester ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.social_reply ENABLE ROW LEVEL SECURITY;
DO $r$ DECLARE x text; BEGIN
  FOREACH x IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = x) THEN
      EXECUTE format('REVOKE ALL ON sales.social_reply_rule, sales.social_reply_tester, sales.social_reply FROM %I', x);
    END IF;
  END LOOP;
END $r$;
