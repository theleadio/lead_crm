import { graph, GraphError, publishFailed } from "./graph.ts";
import { postText } from "./planner.ts";

// Posting to LEAD's Facebook Page with the Graph API. No database here.
//
//   words only (and a link):  POST /{page}/feed     message, link
//   one image:                POST /{page}/photos   url, caption
//   several images:           POST /{page}/photos   url, published=false
//                             for each, then
//                             POST /{page}/feed     message, attached_media
//
// The Page token needs `pages_manage_posts` (and the permissions Meta pairs
// with it, such as `pages_read_engagement`); check Meta's current docs before
// creating it, because Meta changes these. The token goes in the POST body,
// never the URL, so it can't end up in a log.

export type FacebookConfig = {
  pageId: string;
  token: string;
  graphVersion: string;
  fetchImpl?: typeof fetch;
};

// The Page token set directly in env, or null while any part is missing.
// connect.ts prefers META_SYSTEM_USER_TOKEN and falls back to this.
export function facebookConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
): FacebookConfig | null {
  const pageId = env.FACEBOOK_PAGE_ID?.trim();
  const token = env.FACEBOOK_PAGE_TOKEN?.trim();
  if (!pageId || !token || !/^\d+$/.test(pageId)) return null;
  return {
    pageId,
    token,
    graphVersion: env.META_GRAPH_VERSION?.trim() || "v25.0",
  };
}

export type FacebookPost = {
  body: string;
  link: string | null;
  // Public https links, in order.
  imageUrls: string[];
};

export type FacebookResult =
  | { ok: true; id: string; url: string | null }
  // `retry`: worth another attempt later (Facebook busy or unreachable, or a
  // rate limit). The error is a short reason, never the token.
  | { ok: false; error: string; retry: boolean };

const call = (
  cfg: FacebookConfig,
  path: string,
  fields: Record<string, string>,
) => graph(cfg, "Facebook", "POST", `${cfg.pageId}/${path}`, fields);

const postUrl = (id: string) => `https://www.facebook.com/${id}`;

export async function publishToFacebook(
  cfg: FacebookConfig,
  post: FacebookPost,
): Promise<FacebookResult> {
  try {
    if (post.imageUrls.length === 0) {
      const fields: Record<string, string> = { message: post.body.trim() };
      if (post.link) fields.link = post.link;
      const r = await call(cfg, "feed", fields);
      return { ok: true, id: r.id as string, url: postUrl(r.id as string) };
    }
    // A photo post can't carry a link card, so the link goes in the text.
    const text = postText(post.body, post.link, true);
    if (post.imageUrls.length === 1) {
      const r = await call(cfg, "photos", {
        url: post.imageUrls[0],
        caption: text,
      });
      // /photos answers the photo's id and, for a published photo, the
      // feed post's id; the post is what people see.
      const id = typeof r.post_id === "string" ? r.post_id : (r.id as string);
      return { ok: true, id, url: postUrl(id) };
    }
    const media: string[] = [];
    for (const url of post.imageUrls) {
      try {
        const r = await call(cfg, "photos", { url, published: "false" });
        media.push(r.id as string);
      } catch (e) {
        // Nothing is public yet, so trying again can't post twice.
        if (e instanceof GraphError)
          return { ok: false, error: e.message, retry: e.retry };
        throw e;
      }
    }
    const r = await call(cfg, "feed", {
      message: text,
      attached_media: JSON.stringify(media.map((id) => ({ media_fbid: id }))),
    });
    return { ok: true, id: r.id as string, url: postUrl(r.id as string) };
  } catch (e) {
    if (e instanceof GraphError) return publishFailed(e, "the Page");
    throw e;
  }
}
