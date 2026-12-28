// Which ad a deal's lead came from, for the deal card and the deal page.
// Read from the deal's own source touchpoint only: a deal with no source, or
// one whose source is not an ad, shows nothing rather than a guess from the
// person's other visits. Names come from meta_ad_insight (the daily Meta
// sync), so reading the board calls no outside API.
import type postgres from "postgres";
import { isSocialPostTouch } from "../attribution/social-post.ts";
import type { DealAd } from "./types.ts";

// Joined onto a query whose deal is aliased `d`. Adds `ast` (the source
// touchpoint) and `ai` (the ad's newest insight row).
export function adJoinSql(sql: postgres.Sql) {
  return sql`
  LEFT JOIN touchpoint ast ON ast.id = d.source_touchpoint_id
    AND ast.channel IN ('lead_form', 'ctwa', 'web_form')
  LEFT JOIN LATERAL (
    SELECT i.campaign_name, i.adset_name, i.ad_name FROM meta_ad_insight i
    WHERE i.ad_id = coalesce(ast.utm_ad_id, ast.utm_content)
    ORDER BY i.day DESC LIMIT 1
  ) ai ON true`;
}

// The columns toDealAd reads.
export function adColumnsSql(sql: postgres.Sql) {
  return sql`
    ast.channel AS ad_channel, ast.utm_source AS ad_source,
    ast.fbclid IS NOT NULL AS ad_fbclid, ast.utm_campaign AS ad_utm_campaign,
    ast.utm_medium AS ad_utm_medium,
    ast.utm_campaign_id AS ad_campaign_id,
    coalesce(ast.utm_ad_id, ast.utm_content) AS ad_ref,
    ast.landing_url AS ad_url, ast.form_name AS ad_form,
    ai.ad_name, ai.adset_name,
    coalesce(ai.campaign_name,
      (SELECT i.campaign_name FROM meta_ad_insight i
       WHERE i.campaign_id = ast.utm_campaign_id
       ORDER BY i.day DESC LIMIT 1)) AS ad_campaign_name`;
}

const META_SOURCES = ["facebook", "fb", "instagram", "ig", "meta"];
const digits = (v: string | null | undefined) =>
  v && /^\d+$/.test(v) ? v : null;

// Only a link to Meta itself: a click-to-WhatsApp referral carries the ad's
// (or post's) address. A website touch's landing_url is our own page.
function metaLink(url: string | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    const ok = /(^|\.)(facebook\.com|instagram\.com|fb\.me)$/.test(u.hostname);
    return u.protocol === "https:" && ok ? u.href : null;
  } catch {
    return null;
  }
}

export function toDealAd(r: Record<string, unknown>): DealAd | null {
  const s = (k: string) => (r[k] as string | null) || null;
  const channel = s("ad_channel");
  if (!channel) return null;
  const source = s("ad_source")?.toLowerCase() ?? "";
  const adId = digits(s("ad_ref"));
  const utmCampaign = s("ad_utm_campaign");
  // A UTM campaign typed as words is a name; a bare number is only an id.
  const campaign =
    s("ad_campaign_name") ??
    (utmCampaign && !digits(utmCampaign) ? utmCampaign : null);

  if (channel === "web_form") {
    // A normal post from the Social page is not an ad.
    if (
      isSocialPostTouch({
        utmMedium: s("ad_utm_medium"),
        utmCampaign,
        utmCampaignId: s("ad_campaign_id"),
        utmAdId: adId,
      })
    )
      return null;
    const fromMeta = !!r.ad_fbclid || META_SOURCES.includes(source);
    // Any shared Facebook link adds fbclid, so it takes a campaign or an ad
    // to call a website sign-up one of ours.
    if (!fromMeta || !(campaign || adId || s("ad_campaign_id"))) return null;
  }
  const platform =
    source === "instagram" || source === "ig"
      ? "Instagram"
      : // Lead forms and WhatsApp chats default to "facebook" when Meta does
        // not say which, so only a website tag is believed.
        channel === "web_form" && (source === "facebook" || source === "fb")
        ? "Facebook"
        : null;
  const kind =
    channel === "ctwa"
      ? "WhatsApp ad"
      : channel === "lead_form"
        ? "Meta lead form"
        : "Website form";
  return {
    source: platform ? `${kind} · ${platform}` : kind,
    campaign,
    adSet: s("adset_name"),
    ad: s("ad_name"),
    adId,
    form: channel === "ctwa" ? null : s("ad_form"),
    link: channel === "ctwa" ? metaLink(s("ad_url")) : null,
  };
}
