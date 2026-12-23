import { requestHost } from "@/lib/sales/sites/host";
import { handleRender } from "@/lib/sales/sites/serve";

export const dynamic = "force-dynamic";

// Public pages. Reached through the proxy's rewrite from the public host;
// handleRender also refuses any other host.
async function handle(
  req: Request,
  ctx: { params: Promise<{ path?: string[] }> },
) {
  const { path } = await ctx.params;
  return handleRender(
    requestHost(req.headers, process.env),
    "/" + (path ?? []).join("/"),
    new URL(req.url).search,
  );
}

export const GET = handle;
export const HEAD = handle;
