import type postgres from "postgres";

// The mark of a normal (unpaid) post from the Social page.
//
// Facebook adds `fbclid` to every link people click, paid or not, and a post's
// link says utm_source=facebook just as an ad's does. So neither can tell a
// normal post from an ad. The mark is utm_medium=social together with a
// utm_campaign that starts with "social-": the Social page writes both
// (lib/sales/social/links.ts), and so does the marketer's guide for links
// tagged by hand. LEAD's ads say utm_medium=paid or the ad set's name.
//
// Anything that names a real ad (a campaign id, an ad id, or Meta's number in
// utm_content or utm_term) is an ad whatever else it says.

export const SOCIAL_MEDIUM = "social";
export const SOCIAL_CAMPAIGN = "social-";

const META_ID = /^[0-9]{6,}$/;

export function isSocialPostTouch(t: {
  utmMedium?: string | null;
  utmCampaign?: string | null;
  utmCampaignId?: string | null;
  utmAdId?: string | null;
  utmContent?: string | null;
  utmTerm?: string | null;
}): boolean {
  return (
    (t.utmMedium ?? "").trim().toLowerCase() === SOCIAL_MEDIUM &&
    (t.utmCampaign ?? "").trim().toLowerCase().startsWith(SOCIAL_CAMPAIGN) &&
    !t.utmCampaignId &&
    !t.utmAdId &&
    !META_ID.test(t.utmContent ?? "") &&
    !META_ID.test(t.utmTerm ?? "")
  );
}

// The same rule on a touchpoint row. Never NULL, so NOT (…) is safe.
export function socialPostTouchSql(sql: postgres.Sql, alias = "t") {
  const c = (name: string) => sql(`${alias}.${name}`);
  return sql`(
    lower(btrim(coalesce(${c("utm_medium")}, ''))) = ${SOCIAL_MEDIUM}
    AND lower(btrim(coalesce(${c("utm_campaign")}, ''))) LIKE ${`${SOCIAL_CAMPAIGN}%`}
    AND ${c("utm_campaign_id")} IS NULL
    AND ${c("utm_ad_id")} IS NULL
    AND coalesce(${c("utm_content")}, '') !~ '^[0-9]{6,}$'
    AND coalesce(${c("utm_term")}, '') !~ '^[0-9]{6,}$')`;
}
