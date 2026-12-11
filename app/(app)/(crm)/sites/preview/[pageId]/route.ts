import { getCurrentUser } from "@/lib/sales/auth/current-user";
import { canViewSites } from "@/lib/sales/sites/permissions";
import { loadValues } from "@/lib/sales/sites/custom-values";
import { renderDraft } from "@/lib/sales/sites/render/html";
import { fullPageCode } from "@/lib/sales/sites/embed";
import {
  codeResponse,
  csp,
  newNonce,
  renderDocument,
  toSite,
} from "@/lib/sales/sites/serve";
import { db } from "@/lib/sales/sql";

export const dynamic = "force-dynamic";

// Draft preview on the app host, same renderer as the live page.
// ?thumb=1 is the small picture on the funnel page: the CRM itself may frame
// it (frame-ancestors 'self'), and no tracking pixels are added.
export async function GET(
  req: Request,
  ctx: { params: Promise<{ pageId: string }> },
) {
  const thumb = new URL(req.url).searchParams.get("thumb") === "1";
  const res = await draft(ctx, thumb);
  if (!thumb) return res;
  const policy = res.headers.get("Content-Security-Policy");
  if (policy)
    res.headers.set(
      "Content-Security-Policy",
      policy.replace("frame-ancestors 'none'", "frame-ancestors 'self'"),
    );
  return res;
}

async function draft(
  ctx: { params: Promise<{ pageId: string }> },
  thumb: boolean,
): Promise<Response> {
  const user = await getCurrentUser();
  if (!user || !canViewSites(user.role))
    return new Response("Not found", { status: 404 });
  const { pageId } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(pageId))
    return new Response("Not found", { status: 404 });
  const [p] = await db()`
    SELECT v.project, p.id AS pid, p.site_id, s.id, s.domain, s.language, s.settings
    FROM sales.site_page p
    JOIN sales.page_version v ON v.page_id = p.id AND v.variant = 'A' AND v.status = 'draft'
    JOIN sales.site s ON s.id = p.site_id
    WHERE p.id = ${pageId}`;
  if (!p) return new Response("Not found", { status: 404 });
  const site0 = toSite(p as never);
  const site = thumb
    ? { ...site0, settings: { ...site0.settings, pixels: {} } }
    : site0;
  const code = fullPageCode(p.project);
  if (code)
    return codeResponse({ code, values: await loadValues(code) }, site, {
      "X-Robots-Tag": "noindex",
      "Cache-Control": "no-store",
    });
  const steps =
    (await db()`SELECT id, path FROM sales.site_page WHERE site_id = ${p.site_id} ORDER BY position`) as unknown as {
      id: string;
      path: string;
    }[];
  const tree = renderDraft(p.project, { site, steps, pageId, draft: true });
  if (!tree.ok)
    return new Response(tree.message, {
      status: 422,
      headers: { "Cache-Control": "no-store" },
    });
  const nonce = newNonce();
  return new Response(
    renderDocument(
      {
        html: tree.html,
        css: tree.css,
        values: await loadValues(`${tree.html}${tree.css}`),
      },
      site,
      nonce,
    ),
    {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "X-Robots-Tag": "noindex",
        "Cache-Control": "no-store",
        "Content-Security-Policy": csp(nonce),
      },
    },
  );
}
