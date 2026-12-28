import type { FacebookResult } from "./facebook.ts";
import { graph, GraphError, type GraphConfig } from "./graph.ts";
import { postText } from "./planner.ts";

// Posting to LEAD's Instagram account with the Graph API (Instagram API with
// Facebook Login). No database here.
//
//   one image:       POST /{ig}/media   image_url, caption
//   several images:  POST /{ig}/media   image_url, is_carousel_item for each,
//                    then POST /{ig}/media  media_type=CAROUSEL, children
//   both:            wait until the container is FINISHED, then
//                    POST /{ig}/media_publish  creation_id
//
// Meta fetches each image from its public link, and takes JPEG only. The token
// is the Page token, with `instagram_basic` and `instagram_content_publish`.

export type InstagramConfig = GraphConfig & {
  igUserId: string;
  // Between two looks at a container; tests set 0.
  pollMs?: number;
};

export type InstagramPost = {
  body: string;
  link: string | null;
  imageUrls: string[];
};

const POLLS = 20;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function publishToInstagram(
  cfg: InstagramConfig,
  post: InstagramPost,
): Promise<FacebookResult> {
  const call = (
    method: "GET" | "POST",
    path: string,
    fields: Record<string, string>,
  ) => graph(cfg, "Instagram", method, path, fields);

  const container = async (fields: Record<string, string>) => {
    const id = (await call("POST", `${cfg.igUserId}/media`, fields))
      .id as string;
    for (let i = 0; i < POLLS; i++) {
      const c = await call("GET", id, { fields: "status_code" });
      if (c.status_code === "FINISHED") return id;
      if (c.status_code === "ERROR" || c.status_code === "EXPIRED")
        throw new GraphError(
          "Instagram could not use an image. Check it is a JPG between 4:5 (tall) and 1.91:1 (wide).",
          false,
        );
      await sleep(cfg.pollMs ?? 3000);
    }
    throw new GraphError("Instagram is still reading the images", true);
  };

  if (post.imageUrls.length === 0)
    return {
      ok: false,
      error: "Instagram needs at least one image.",
      retry: false,
    };

  let creation: string;
  try {
    const caption = postText(post.body, post.link, true);
    if (post.imageUrls.length === 1)
      creation = await container({ image_url: post.imageUrls[0], caption });
    else {
      const children: string[] = [];
      for (const image_url of post.imageUrls)
        children.push(await container({ image_url, is_carousel_item: "true" }));
      creation = await container({
        media_type: "CAROUSEL",
        children: children.join(","),
        caption,
      });
    }
  } catch (e) {
    // Nothing is public yet, so trying again can't post twice.
    if (e instanceof GraphError)
      return { ok: false, error: e.message, retry: e.retry };
    throw e;
  }

  let id: string;
  try {
    id = (
      await call("POST", `${cfg.igUserId}/media_publish`, {
        creation_id: creation,
      })
    ).id as string;
  } catch (e) {
    if (!(e instanceof GraphError)) throw e;
    // A cut-off or busy answer here may still have published, so a person
    // looks first: it is never retried on its own.
    return {
      ok: false,
      error: e.retry
        ? `${e.message}. Check Instagram before retrying: it may already be live.`
        : e.message,
      retry: false,
    };
  }
  // The post is live whatever happens to this last question.
  try {
    const m = await call("GET", id, { fields: "permalink" });
    return {
      ok: true,
      id,
      url: typeof m.permalink === "string" ? m.permalink : null,
    };
  } catch {
    return { ok: true, id, url: null };
  }
}
