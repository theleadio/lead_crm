import { socialPostTouchSql } from "../../attribution/social-post.ts";
import { normalizeSource } from "../../attribution/source.ts";
import { PAID_SEAT } from "../../reports/weekly.ts";
import { db } from "../sql.ts";
import { handTags, POST_KEY, postKey } from "./links.ts";
import type { Post } from "./social.ts";

// What each post brought in, from the tags on its links (links.ts):
//   opt-ins       people who filled in a form (an order form too) after
//                 arriving through the post
//   paid sign-ups paid seats whose last known source before the sign-up was
//                 the post: the rule Reports' weekly summary uses
// Counts only, no names.

export type PostSignups = {
  optIns: number;
  paid: number;
  // Opt-ins by channel, biggest first.
  bySource: { source: string | null; optIns: number }[];
};

type Touch = {
  person_id: string;
  at: Date;
  source: string | null;
  medium: string | null;
  campaign: string;
  is_post: boolean;
};

export async function signupsForPosts(
  posts: Post[],
): Promise<Map<string, PostSignups>> {
  const out = new Map<string, PostSignups>();
  if (posts.length === 0) return out;
  const sql = db();
  const hand = new Map(posts.map((p) => [p.id, handTags(p)]));
  const typed = [...new Set([...hand.values()].flat().map((h) => h.campaign))];
  const keys = posts.map((p) => `-${postKey(p.id)}`);

  const campaign = sql`lower(btrim(t.utm_campaign))`;
  const isPost = socialPostTouchSql(sql);
  const mine = sql`(${campaign} = ANY(${typed}::text[])
    OR (${isPost} AND right(${campaign}, ${POST_KEY + 1}::int) = ANY(${keys}::text[])))`;

  const [touches, seats] = await Promise.all([
    sql<Touch[]>`
      SELECT t.person_id, t.occurred_at AS at, lower(t.utm_source) AS source,
             lower(btrim(t.utm_medium)) AS medium, ${campaign} AS campaign,
             ${isPost} AS is_post
      FROM touchpoint t
      JOIN person p ON p.id = t.person_id
      WHERE t.channel = 'web_form' AND ${mine}
        AND p.deleted_at IS NULL AND p.merged_into_id IS NULL`,
    sql<(Touch & { class_id: string })[]>`
      WITH seat AS (
        SELECT DISTINCT ON (e.person_id, e.class_id)
               e.person_id, e.class_id, e.created_at
        FROM enrolment e
        JOIN person p ON p.id = e.person_id
        JOIN class cl ON cl.id = e.class_id
        JOIN course co ON co.id = cl.course_id
        WHERE e.status IN ${sql(PAID_SEAT)}
          AND co.list_price_myr IS DISTINCT FROM 0
          AND p.deleted_at IS NULL AND p.merged_into_id IS NULL
          AND e.person_id IN (
            SELECT t.person_id FROM touchpoint t
            WHERE t.channel = 'web_form' AND ${mine})
        ORDER BY e.person_id, e.class_id, e.created_at
      )
      SELECT s.person_id, s.class_id, lt.*
      FROM seat s
      JOIN LATERAL (
        SELECT t.occurred_at AS at, lower(t.utm_source) AS source,
               lower(btrim(t.utm_medium)) AS medium, ${campaign} AS campaign,
               ${isPost} AS is_post
        FROM touchpoint t
        WHERE t.person_id = s.person_id AND t.occurred_at <= s.created_at
          AND (t.channel NOT IN ('import', 'payment_link')
               OR t.utm_source IS NOT NULL OR t.utm_campaign IS NOT NULL
               OR t.fbclid IS NOT NULL OR t.ctwa_clid IS NOT NULL
               OR t.gclid IS NOT NULL)
        ORDER BY t.occurred_at DESC, t.id
        LIMIT 1
      ) lt ON lt.campaign IS NOT NULL`,
  ]);

  for (const p of posts) {
    const key = `-${postKey(p.id)}`;
    const typedHere = hand.get(p.id)!;
    // A copied post carries the same typed tag, so that tag only counts from
    // the moment this post went out.
    const live = p.channels
      .map((c) => c.postedAt?.getTime() ?? Infinity)
      .reduce((a, b) => Math.min(a, b), Infinity);
    const fromHere = (t: Touch) =>
      (t.is_post && t.campaign.endsWith(key)) ||
      typedHere.some(
        (h) =>
          h.campaign === t.campaign &&
          (h.medium === null || h.medium === t.medium) &&
          (h.source === null || normalizeSource(h.source) === t.source) &&
          t.at.getTime() >= live,
      );
    const people = new Set<string>();
    const bySource = new Map<string | null, Set<string>>();
    for (const t of touches) {
      if (!fromHere(t)) continue;
      people.add(t.person_id);
      bySource.set(
        t.source,
        (bySource.get(t.source) ?? new Set()).add(t.person_id),
      );
    }
    out.set(p.id, {
      optIns: people.size,
      paid: seats.filter(fromHere).length,
      bySource: [...bySource]
        .map(([source, s]) => ({ source, optIns: s.size }))
        .sort((a, b) => b.optIns - a.optIns),
    });
  }
  return out;
}
