import type { NextRequest } from "next/server";
import { readSigned } from "@/lib/website/auth";
import { websiteSitemapPaths } from "@/lib/website/pages";

export const dynamic = "force-dynamic";

// GET /api/website/sitemap
// Paths of the live landing pages that should be in thelead.io's sitemap: published
// "page" steps (not payment or thank-you) of funnels that are not set to noindex, under
// /certifications/ and /programmes-events/, each ending with "/". Signed like the other
// /api/website routes.
export async function GET(req: NextRequest) {
  const auth = await readSigned(req, 0);
  if (!auth.ok) return auth.res;
  return Response.json(
    { paths: await websiteSitemapPaths() },
    { headers: { "Cache-Control": "no-store" } },
  );
}
