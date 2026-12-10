-- =============================================================================
-- LEAD CRM — migration 031
-- A `website` schema for the landing pages the Astro site (thelead.io) serves
-- and edits. Same database as the CRM, its own tables (Shawn, 10 Dec 2026).
--
-- Why a schema of its own: the website's editor writes here and the CRM only
-- reads. A database role limited to this schema (scripts/website-editor-role.sql)
-- can then never touch people, payments or enrolments.
--
-- The tables copy the shape of sales.site, sales.site_page and
-- sales.page_version on purpose (same html, css, project and settings), so the
-- funnels now in the CRM copy over 1:1 (scripts/website-import.ts) and the
-- page scripts (form, coupon, checkout) keep working. One difference: a page's
-- live path is stored on the page itself (website.page.path, unique) and a page
-- is live when active_version_id is set. There is no separate routing table.
--
-- Nothing reads these tables until the Astro site and the /api/website/*
-- routes are switched on, and nothing here changes an existing table.
-- Re-running is harmless (IF NOT EXISTS everywhere).
-- Rollback (drops every page; take a copy first):
--   DROP SCHEMA website CASCADE;
-- Production: apply by hand, only on Shawn's OK.
-- =============================================================================

BEGIN;

CREATE SCHEMA IF NOT EXISTS website;

-- A funnel is the ordered set of steps for one course page: landing, payment,
-- thank-you. `settings` holds the pixels, SEO, payment mode and WhatsApp link
-- (the shape of sales.site.settings, lib/sales/sites/model.ts).
CREATE TABLE IF NOT EXISTS website.funnel (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug        text NOT NULL UNIQUE
                CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name        text NOT NULL,
  language    text NOT NULL CHECK (language IN ('en','zh')),
  settings    jsonb NOT NULL DEFAULT '{}',
  created_by  text,            -- editor's AI365 email
  updated_by  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS website.page (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  funnel_id          uuid NOT NULL REFERENCES website.funnel(id) ON DELETE CASCADE,
  position           integer NOT NULL,
  name               text NOT NULL,
  -- The public path on thelead.io, for example
  -- /certifications/claude-ai-video-editing-cn-payment
  path               text NOT NULL UNIQUE
                       CHECK (path ~ '^/([a-z0-9]+(-[a-z0-9]+)*)(/[a-z0-9]+(-[a-z0-9]+)*){0,4}$'),
  kind               text NOT NULL DEFAULT 'page'
                       CHECK (kind IN ('page','checkout','thank_you')),
  active_version_id  uuid,     -- the published version; null = not live
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (funnel_id, position) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX IF NOT EXISTS website_page_funnel ON website.page (funnel_id);

CREATE TABLE IF NOT EXISTS website.page_version (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id       uuid NOT NULL REFERENCES website.page(id) ON DELETE CASCADE,
  variant       text NOT NULL DEFAULT 'A',
  project       jsonb NOT NULL DEFAULT '{}',
  html          text NOT NULL DEFAULT '',
  css           text NOT NULL DEFAULT '',
  status        text NOT NULL DEFAULT 'draft'
                  CHECK (status IN ('draft','published','archived')),
  published_by  text,
  published_at  timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS website_page_version_one_draft
  ON website.page_version (page_id, variant) WHERE status = 'draft';
CREATE INDEX IF NOT EXISTS website_page_version_page
  ON website.page_version (page_id);

-- Old address to new address (ai.thelead.io paths, retired slugs).
CREATE TABLE IF NOT EXISTS website.redirect (
  from_path  text PRIMARY KEY
               CHECK (from_path ~ '^/[a-z0-9/_-]+$'),
  to_path    text NOT NULL
);

-- The browser never reads these tables: both apps use a server connection.
ALTER TABLE website.funnel       ENABLE ROW LEVEL SECURITY;
ALTER TABLE website.page         ENABLE ROW LEVEL SECURITY;
ALTER TABLE website.page_version ENABLE ROW LEVEL SECURITY;
ALTER TABLE website.redirect     ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON SCHEMA website FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA website FROM %I', r);
    END IF;
  END LOOP;
END $$;

COMMIT;
