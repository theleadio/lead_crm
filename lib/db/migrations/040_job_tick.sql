-- One row per background workflow that signed-in CRM pages may start early
-- (lib/jobs/tick.ts). GitHub starts the 5-minute schedules hours late, so an
-- open CRM page asks the server to start them; started_at is the claim that
-- lets only one of many tabs do it. Nothing reads it until the Netlify
-- variable JOB_TICK_GITHUB_TOKEN is set. Safe to run twice.
CREATE TABLE IF NOT EXISTS job_tick (
  name       text PRIMARY KEY,
  started_at timestamptz NOT NULL DEFAULT 'epoch'
);
INSERT INTO job_tick (name) VALUES ('wati'), ('sales-jobs')
  ON CONFLICT (name) DO NOTHING;
