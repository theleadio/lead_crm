import { handleEmbed } from "../sales/sites/embed.ts";
import { PUBLIC_HOST } from "../sales/sites/host.ts";

// The framed HTML of a published page's Embed block, for the Astro site to
// serve at /api/site/embed/<pageId>/<elementId> on thelead.io. Same document and
// sandbox CSP as the CRM's own route. The CDN cache headers are dropped: this
// response answers a signed call and must never be cached by the CRM's edge.
export async function websiteEmbed(
  pageId: string,
  elementId: string,
): Promise<Response> {
  const r = await handleEmbed(PUBLIC_HOST, pageId, elementId);
  if (r.status !== 200)
    return new Response("Not found", {
      status: 404,
      headers: { "Cache-Control": "no-store" },
    });
  const headers = new Headers(r.headers);
  headers.delete("netlify-cdn-cache-control");
  headers.delete("netlify-cache-tag");
  headers.set("Cache-Control", "no-store");
  return new Response(r.body, { status: 200, headers });
}
