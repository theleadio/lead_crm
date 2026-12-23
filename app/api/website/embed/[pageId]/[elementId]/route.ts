import type { NextRequest } from "next/server";
import { readSigned } from "@/lib/website/auth";
import { websiteEmbed } from "@/lib/website/embed";

export const dynamic = "force-dynamic";

// GET /api/website/embed/<pageId>/<elementId> (signed). The framed HTML of an
// Embed block; Astro serves it at /api/site/embed/<pageId>/<elementId>, which is
// where the page's iframe points. Pass on the body, content-type and
// content-security-policy exactly as returned.
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ pageId: string; elementId: string }> },
) {
  const auth = await readSigned(req, 0);
  if (!auth.ok) return auth.res;
  const { pageId, elementId } = await params;
  return websiteEmbed(pageId, elementId);
}
