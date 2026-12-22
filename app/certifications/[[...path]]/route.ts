import { requestHost } from "@/lib/sales/sites/host";
import { handleRender } from "@/lib/sales/sites/serve";

export const dynamic = "force-dynamic";

// The website (thelead.io) serves /certifications/* by proxying to this app.
// On a Netlify-to-Netlify proxy hop the app's edge proxy (proxy.ts) can be
// skipped, so the host-based rewrite to /site-render never runs. This route
// serves the same pages without it. handleRender refuses any host that is not
// a render host, so crm.thelead.io/certifications/... stays a 404.
async function handle(
  req: Request,
  ctx: { params: Promise<{ path?: string[] }> },
) {
  const { path } = await ctx.params;
  return handleRender(
    requestHost(req.headers, process.env),
    "/certifications/" + (path ?? []).join("/"),
    new URL(req.url).search,
  );
}

export const GET = handle;
export const HEAD = handle;
