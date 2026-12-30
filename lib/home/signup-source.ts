// Where a workshop sign-up came from: an ad, not an ad (website, our own posts,
// a shared link), or we can't tell. Read from the sign-up's touchpoint.
import type postgres from "postgres";
import { socialPostTouchSql } from "../attribution/social-post.ts";

// True only for what nothing but an ad carries. `fbclid` alone is not proof:
// Facebook adds it to every link people click, paid or not.
export function adTouchSql(sql: postgres.Sql, alias = "t") {
  const c = (name: string) => sql`${sql(`${alias}.${name}`)}`;
  return sql`(NOT ${socialPostTouchSql(sql, alias)}
    AND (${c("utm_ad_id")} IS NOT NULL OR ${c("utm_campaign_id")} IS NOT NULL
         OR coalesce(${c("utm_content")}, '') ~ '^[0-9]{6,}$'
         OR coalesce(${c("utm_term")}, '') ~ '^[0-9]{6,}$'
         OR ${c("ctwa_clid")} IS NOT NULL OR ${c("gclid")} IS NOT NULL
         OR ${c("gbraid")} IS NOT NULL OR ${c("wbraid")} IS NOT NULL
         OR lower(btrim(coalesce(${c("utm_medium")}, '')))
            IN ('paid', 'cpc', 'ppc', 'paid_social')))`;
}

// Not an ad: a page address was recorded and it carries no click id, or it is
// one of the Social page's own posts.
export function organicTouchSql(sql: postgres.Sql, alias = "t") {
  const c = (name: string) => sql`${sql(`${alias}.${name}`)}`;
  return sql`(NOT ${adTouchSql(sql, alias)}
    AND (${socialPostTouchSql(sql, alias)}
         OR (${c("channel")} = 'web_form' AND ${c("landing_url")} IS NOT NULL
             AND ${c("fbclid")} IS NULL AND ${c("ttclid")} IS NULL
             AND ${c("li_fat_id")} IS NULL)))`;
}
