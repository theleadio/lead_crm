-- lead_sales migration 014: likes, comments and shares on social posts.
--
-- Filled by the social job (lib/sales/social/stats.ts) for posts it published
-- itself. stats_at is when Meta was last asked. The pages and the job also
-- work before this has run: they just show no numbers.

ALTER TABLE sales.social_post_channel
  ADD COLUMN IF NOT EXISTS likes    integer CHECK (likes >= 0),
  ADD COLUMN IF NOT EXISTS comments integer CHECK (comments >= 0),
  ADD COLUMN IF NOT EXISTS shares   integer CHECK (shares >= 0),
  ADD COLUMN IF NOT EXISTS stats_at timestamptz;
