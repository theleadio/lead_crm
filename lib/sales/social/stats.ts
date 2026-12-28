import { db } from "../sql.ts";
import type { SocialAccounts } from "./connect.ts";
import { graph, GraphError } from "./graph.ts";

// How a published post is doing: likes, comments and shares, read from Meta
// for the posts the job published itself (it knows their ids). Reach and
// clicks need permissions the token doesn't have (read_insights and
// instagram_manage_insights), so they are not here.
//
// One call a post, at most every 6 hours, for 30 days, 25 posts a run.

type Counts = {
  likes: number | null;
  comments: number | null;
  shares: number | null;
};

const count = (v: unknown) =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null;
const total = (v: unknown) =>
  count(
    (v as { summary?: { total_count?: unknown } } | undefined)?.summary
      ?.total_count,
  );

async function read(
  accounts: SocialAccounts,
  channel: string,
  id: string,
): Promise<Counts | null> {
  if (channel === "facebook") {
    const r = await graph(accounts.facebook, "Facebook", "GET", id, {
      fields:
        "id,shares,reactions.limit(0).summary(total_count),comments.limit(0).summary(total_count)",
    });
    return {
      likes: total(r.reactions),
      comments: total(r.comments),
      // Facebook leaves `shares` out when there are none.
      shares:
        r.shares === undefined
          ? 0
          : count((r.shares as { count?: unknown }).count),
    };
  }
  if (!accounts.instagram) return null;
  const r = await graph(accounts.instagram, "Instagram", "GET", id, {
    fields: "id,like_count,comments_count",
  });
  return {
    likes: count(r.like_count),
    comments: count(r.comments_count),
    shares: null,
  };
}

export async function refreshStats(
  accounts: SocialAccounts,
  max = 25,
): Promise<{ read: number; failed: number }> {
  const sql = db();
  const out = { read: 0, failed: 0 };
  // The columns come with migration 014, which may be run after the code.
  const [{ ready }] = await sql`
    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'sales' AND table_name = 'social_post_channel'
        AND column_name = 'stats_at') AS ready`;
  if (!ready) return out;
  const channels = accounts.instagram
    ? ["facebook", "instagram"]
    : ["facebook"];
  const rows = await sql`
    SELECT post_id, channel, external_id FROM sales.social_post_channel
    WHERE channel = ANY(${channels}::text[]) AND status = 'posted'
      AND external_id IS NOT NULL
      AND posted_at > now() - interval '30 days'
      AND (stats_at IS NULL OR stats_at < now() - interval '6 hours')
    ORDER BY stats_at NULLS FIRST, posted_at DESC
    LIMIT ${max}`;
  for (const r of rows) {
    let c: Counts | null = null;
    try {
      c = await read(accounts, r.channel, r.external_id);
    } catch (e) {
      if (!(e instanceof GraphError)) throw e;
      out.failed++;
      // Meta is busy or limiting us: leave the rest for the next run.
      if (e.retry) break;
    }
    // A post Meta won't answer for (deleted, say) keeps its last numbers and
    // is asked about again in 6 hours, not on every run.
    await sql`
      UPDATE sales.social_post_channel
      SET stats_at = now(),
          likes = coalesce(${c?.likes ?? null}::int, likes),
          comments = coalesce(${c?.comments ?? null}::int, comments),
          shares = coalesce(${c?.shares ?? null}::int, shares)
      WHERE post_id = ${r.post_id} AND channel = ${r.channel}`;
    if (c) out.read++;
  }
  return out;
}
