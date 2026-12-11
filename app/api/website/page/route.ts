import type { NextRequest } from "next/server";
import { readSigned } from "@/lib/website/auth";
import { resolveWebsitePage } from "@/lib/website/pages";

export const dynamic = "force-dynamic";

// GET /api/website/page?path=/certifications/<slug>[&render=1]
// The published page behind a thelead.io path (/certifications/<slug> or /programmes-events/<slug>), read from the CRM Sites editor, for the Astro site to render.
// Signed (lib/website/signature.ts). 200 with the page, 301-style
// { redirect } for a retired path, 404 when nothing is live there. Never cached
// by a shared cache: Astro keeps its own short cache.
export async function GET(req: NextRequest) {
  const auth = await readSigned(req, 0);
  if (!auth.ok) return auth.res;
  const path = req.nextUrl.searchParams.get("path") ?? "";
  if (!path.startsWith("/") || path.length > 200)
    return Response.json({ error: "bad_request" }, { status: 400 });
  const page = await resolveWebsitePage(path, {
    render: req.nextUrl.searchParams.get("render") === "1",
  });
  const headers = { "Cache-Control": "no-store" };
  if (page.kind === "not_found")
    return Response.json({ error: "not_found" }, { status: 404, headers });
  if (page.kind === "redirect")
    return Response.json({ redirect: page.to }, { headers });
  return Response.json(page, { headers });
}
