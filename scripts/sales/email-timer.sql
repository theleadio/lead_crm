-- Database timer that starts the sending job (GitHub workflow sales-jobs) when
-- an email campaign is really due: "Send now", or a scheduled time reached.
-- Run once in the Supabase SQL editor. Running it again changes nothing.
--
-- BEFORE running: add a secret in Supabase Vault named  github_actions_token
-- holding a fine-grained GitHub token (repository theleadio/lead_crm only,
-- Actions: Read and write). Never paste the token into this file.
--
-- It does not act while the 29 Dec newsletter is still waiting or sending.
-- To switch it off:  SELECT cron.unschedule('email-timer');

CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

CREATE TABLE IF NOT EXISTS public.job_tick (
  name       text PRIMARY KEY,
  started_at timestamptz NOT NULL DEFAULT 'epoch'
);
INSERT INTO public.job_tick (name) VALUES ('email-timer')
  ON CONFLICT (name) DO NOTHING;

CREATE OR REPLACE FUNCTION sales.email_timer() RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $f$
DECLARE
  token text;
BEGIN
  -- The first big send is started by hand.
  IF EXISTS (SELECT 1 FROM sales.email_campaign
             WHERE id = '082061d8-c575-47f4-9952-a61f2bb0a889'
               AND status IN ('scheduled', 'sending')) THEN
    RETURN 'waiting for the 29 Dec newsletter';
  END IF;

  -- Due: a scheduled time reached (the job ignores ones over 12 hours late),
  -- or emails still queued for a campaign started in the last 3 hours (so a
  -- send that keeps failing is not retried for ever).
  IF NOT EXISTS (
    SELECT 1 FROM sales.email_campaign c
    WHERE (c.status = 'scheduled' AND c.scheduled_at <= now()
           AND c.scheduled_at > now() - interval '12 hours')
       OR (c.status = 'sending' AND c.queued_at > now() - interval '3 hours'
           AND EXISTS (SELECT 1 FROM sales.email_send s
                       WHERE s.campaign_id = c.id AND s.status = 'queued'))
  ) THEN
    RETURN 'nothing due';
  END IF;

  SELECT decrypted_secret INTO token FROM vault.decrypted_secrets
  WHERE name = 'github_actions_token';
  IF token IS NULL THEN
    RETURN 'no token in Vault';
  END IF;

  -- One start per 8 minutes, longer than a sending run. One UPDATE decides, so
  -- two timers at once cannot both start it.
  UPDATE public.job_tick SET started_at = now()
  WHERE name = 'email-timer' AND started_at < now() - interval '8 minutes';
  IF NOT FOUND THEN
    RETURN 'started a short while ago';
  END IF;

  PERFORM net.http_post(
    url := 'https://api.github.com/repos/theleadio/lead_crm/actions/workflows/sales-jobs.yml/dispatches',
    body := '{"ref":"main"}'::jsonb,
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || btrim(token),
      'Accept', 'application/vnd.github+json',
      'X-GitHub-Api-Version', '2022-11-28',
      'Content-Type', 'application/json',
      'User-Agent', 'lead-crm-email-timer'),
    timeout_milliseconds := 10000);
  RETURN 'asked GitHub to start';
END
$f$;

REVOKE ALL ON FUNCTION sales.email_timer() FROM PUBLIC;
DO $d$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION sales.email_timer() FROM %I', r);
    END IF;
  END LOOP;
END
$d$;

DO $s$
BEGIN
  PERFORM cron.schedule('email-timer', '* * * * *', 'SELECT sales.email_timer()');
END
$s$;

SELECT
  (SELECT count(*) FROM cron.job WHERE jobname = 'email-timer') AS timer_on,
  (SELECT count(*) FROM vault.decrypted_secrets
    WHERE name = 'github_actions_token') AS token_saved,
  sales.email_timer() AS right_now;
