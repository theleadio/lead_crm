import { db } from "../sql.ts";
import { PUBLIC_HOST } from "./host.ts";

// Where a funnel's published pages are read from. "sales" is the CRM's own
// Sites tables (ai.thelead.io, served by this app). "website" is the website
// schema the Astro site on thelead.io writes (migration 031). The form and
// order handlers take the source so one code path serves both until the CRM
// editor is retired.
export type PageSource = "sales" | "website";

export const WEBSITE_HOST = "thelead.io";

export const hostFor = (source: PageSource): string =>
  source === "website" ? WEBSITE_HOST : PUBLIC_HOST;

export type LivePage = {
  path: string;
  settings: unknown;
  html: string;
  // The id of the funnel (website) or site (sales) the page belongs to.
  groupId: string;
};

// The published page behind a form or order element, with its funnel settings.
// `kind` narrows to a payment step for orders.
export async function loadLivePage(
  source: PageSource,
  pageId: string,
  kind?: "checkout",
): Promise<LivePage | null> {
  const sql = db();
  if (source === "website") {
    const [p] = await sql`
      SELECT p.path, p.funnel_id AS group_id, f.settings, v.html
      FROM website.page p JOIN website.funnel f ON f.id = p.funnel_id
      JOIN website.page_version v ON v.id = p.active_version_id AND v.status = 'published'
      WHERE p.id = ${pageId} AND (${kind ?? null}::text IS NULL OR p.kind = ${kind ?? null})`;
    return p
      ? { path: p.path, settings: p.settings, html: p.html ?? "", groupId: p.group_id }
      : null;
  }
  const [p] = await sql`
    SELECT p.path, p.site_id AS group_id, s.settings, v.html
    FROM sales.site_page p JOIN sales.site s ON s.id = p.site_id
    JOIN sales.page_version v ON v.id = p.active_version_id AND v.status = 'published'
    WHERE p.id = ${pageId} AND s.domain = ${PUBLIC_HOST}
      AND (${kind ?? null}::text IS NULL OR p.kind = ${kind ?? null})`;
  return p
    ? { path: p.path, settings: p.settings, html: p.html ?? "", groupId: p.group_id }
    : null;
}

// The live path of another step in the same funnel/site (a form's "go to
// step" target). null when it is not published or belongs to another funnel.
export async function loadStepPath(
  source: PageSource,
  targetPageId: string,
  fromPageId: string,
): Promise<string | null> {
  const sql = db();
  if (source === "website") {
    const [t] = await sql`
      SELECT p.path FROM website.page p
      WHERE p.id::text = ${targetPageId}
        AND p.funnel_id = (SELECT funnel_id FROM website.page WHERE id = ${fromPageId})
        AND p.active_version_id IS NOT NULL`;
    return t ? (t.path as string) : null;
  }
  const [t] = await sql`
    SELECT p.path FROM sales.site_page p
    WHERE p.id::text = ${targetPageId}
      AND p.site_id = (SELECT site_id FROM sales.site_page WHERE id = ${fromPageId})
      AND p.active_version_id IS NOT NULL`;
  return t ? (t.path as string) : null;
}

// The first published thank-you step of the same funnel/site: where Stripe
// sends the buyer back to.
export async function loadThankYouPath(
  source: PageSource,
  groupId: string,
): Promise<string | null> {
  const sql = db();
  if (source === "website") {
    const [t] = await sql`
      SELECT path FROM website.page
      WHERE funnel_id = ${groupId} AND kind = 'thank_you' AND active_version_id IS NOT NULL
      ORDER BY position LIMIT 1`;
    return t ? (t.path as string) : null;
  }
  const [t] = await sql`
    SELECT path FROM sales.site_page
    WHERE site_id = ${groupId} AND kind = 'thank_you' AND active_version_id IS NOT NULL
    ORDER BY position LIMIT 1`;
  return t ? (t.path as string) : null;
}
