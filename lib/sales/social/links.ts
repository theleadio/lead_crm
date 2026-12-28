import {
  SOCIAL_CAMPAIGN,
  SOCIAL_MEDIUM,
} from "../../attribution/social-post.ts";
import { CHANNEL_LABEL, mytDay, type Channel } from "./planner.ts";

// Tracking tags on a post's links, so a sign-up can be traced to the post it
// came from. No database here.
//
// Every link to LEAD's own site gets, when the post goes out:
//   utm_source    the channel: facebook, linkedin, …
//   utm_medium    social
//   utm_campaign  social-30dec-claude-ai-mastery-1a2b3c4d00
//                 (day, page, and the start of the post's id)
// A link that already carries a tag typed by hand is left exactly as it is.
// Links to other sites are never touched.

const OUR_LINK =
  /https?:\/\/(?:www\.|ai\.)?thelead\.io(?![\w.-])[^\s<>"'，。！？、；：（）【】「」《》]*/gi;
// Punctuation that ends the sentence, not the address.
const TAIL = /[.,!?;:)\]}]+$/;
const TAGGED = /[?&]utm_[a-z_]+=/i;

type Tagged = {
  id: string;
  body: string;
  link: string | null;
  scheduledAt: Date | null;
};

const ourLinks = (text: string): string[] =>
  [...text.matchAll(OUR_LINK)].map((m) => m[0].replace(TAIL, ""));

const linksOf = (p: Pick<Tagged, "body" | "link">) => [
  ...(p.link ? ourLinks(p.link) : []),
  ...ourLinks(p.body),
];

export const hasOwnLink = (p: Pick<Tagged, "body" | "link">) =>
  linksOf(p).length > 0;

// How the CRM knows a post again: the end of its utm_campaign. Ten characters,
// so that two posts never share one.
export const POST_KEY = 10;
export const postKey = (id: string) => id.replace(/-/g, "").slice(0, POST_KEY);

const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");

export function postCampaign(p: Tagged, now: Date = new Date()): string {
  const [, m, d] = mytDay(p.scheduledAt ?? now).split("-");
  const first = linksOf(p).find((l) => !TAGGED.test(l));
  const page =
    (first ?? "")
      .replace(/^https?:\/\/[^/?#]+/i, "")
      .split(/[?#]/)[0]
      .split("/")
      .filter(Boolean)
      .pop()
      ?.toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .slice(0, 40)
      .replace(/^-+|-+$/g, "") ?? "";
  return `${SOCIAL_CAMPAIGN}${Number(d)}${MONTHS[Number(m) - 1]}-${page ? `${page}-` : ""}${postKey(p.id)}`;
}

function tagLink(url: string, channel: Channel, campaign: string): string {
  if (TAGGED.test(url)) return url;
  const at = url.indexOf("#");
  const base = at < 0 ? url : url.slice(0, at);
  const hash = at < 0 ? "" : url.slice(at);
  const join = !base.includes("?") ? "?" : /[?&]$/.test(base) ? "" : "&";
  return `${base}${join}utm_source=${channel}&utm_medium=${SOCIAL_MEDIUM}&utm_campaign=${campaign}${hash}`;
}

const tagText = (text: string, channel: Channel, campaign: string) =>
  text.replace(OUR_LINK, (found) => {
    const url = found.replace(TAIL, "");
    return tagLink(url, channel, campaign) + found.slice(url.length);
  });

// The words and link to publish on a channel. An Instagram caption can't hold
// a clickable link, so a tag there would only make it long: it stays clean,
// and bioLink() gives a tagged one for the bio or a story.
export function taggedFor<T extends Tagged>(
  p: T,
  channel: Channel,
  now: Date = new Date(),
): { body: string; link: string | null } {
  if (channel === "instagram") return { body: p.body, link: p.link };
  const campaign = postCampaign(p, now);
  return {
    body: tagText(p.body, channel, campaign),
    link: p.link ? tagText(p.link, channel, campaign) : null,
  };
}

export function bioLink(p: Tagged, now: Date = new Date()): string | null {
  const first = linksOf(p).find((l) => !TAGGED.test(l));
  return first ? tagLink(first, "instagram", postCampaign(p, now)) : null;
}

// Tags typed by hand in a post's own links, to count their sign-ups too.
export type HandTag = {
  campaign: string;
  medium: string | null;
  source: string | null;
};

export function handTags(p: Pick<Tagged, "body" | "link">): HandTag[] {
  const out = new Map<string, HandTag>();
  for (const l of linksOf(p)) {
    let q: URLSearchParams;
    try {
      q = new URL(l).searchParams;
    } catch {
      continue;
    }
    const v = (k: string) => q.get(k)?.trim().toLowerCase() || null;
    const campaign = v("utm_campaign")?.slice(0, 200);
    if (campaign)
      out.set(campaign, {
        campaign,
        medium: v("utm_medium"),
        source: v("utm_source"),
      });
  }
  return [...out.values()];
}

export const sourceLabel = (source: string | null): string =>
  source && Object.hasOwn(CHANNEL_LABEL, source)
    ? CHANNEL_LABEL[source as Channel]
    : (source ?? "Other");
