import { db, withTransaction } from "../sales/sql.ts";
import { PUBLIC_HOST } from "../sales/sites/host.ts";
import { funnelSlug, livePath, planProblems } from "./import-plan.ts";

export type ImportResult = {
  funnels: number;
  pages: number;
  redirects: number;
  lines: string[];
  problems: string[];
  added?: { funnels: number; pages: number; versions: number; redirects: number };
};

// Copies the CRM's Sites funnels (domain ai.thelead.io) into the website
// schema. Rules, also in scripts/website-import.ts:
// - ids are kept, so the pageId in a funnel's forms and orders stays the same;
// - only published and draft versions are copied;
// - a page's public path is its live route when it has one;
// - nothing already in the website schema is overwritten (ON CONFLICT DO
//   NOTHING), so edits made in the Astro editor are safe and it can run again;
// - it only writes to the website schema.
// Dry run unless `apply`.
export async function importWebsite(apply: boolean): Promise<ImportResult> {
  const sql = db();
  const sites = await sql`
    SELECT id, name, language, settings, base_path FROM sales.site
    WHERE domain = ${PUBLIC_HOST} ORDER BY name`;
  const pages = await sql`
    SELECT p.id, p.site_id, p.position, p.name, p.kind, p.active_version_id, p.path,
           (SELECT r.path FROM sales.site_route r
             WHERE r.domain = ${PUBLIC_HOST} AND r.page_id = p.id AND r.redirect_to IS NULL
             ORDER BY length(r.path) LIMIT 1) AS route_path
    FROM sales.site_page p JOIN sales.site s ON s.id = p.site_id
    WHERE s.domain = ${PUBLIC_HOST} ORDER BY p.site_id, p.position`;
  const redirects = await sql`
    SELECT path, redirect_to FROM sales.site_route
    WHERE domain = ${PUBLIC_HOST} AND redirect_to IS NOT NULL`;

  const funnels = sites.map((s) => ({
    id: s.id as string,
    basePath: s.base_path as string,
    pages: pages
      .filter((p) => p.site_id === s.id)
      .map((p) => ({ id: p.id as string, path: livePath(p.path, p.route_path) })),
  }));
  const result: ImportResult = {
    funnels: sites.length,
    pages: pages.length,
    redirects: redirects.length,
    lines: funnels.map(
      (f) => `${funnelSlug(f.basePath) ?? "(no slug)"}  ${f.pages.map((p) => p.path).join("  ")}`,
    ),
    problems: planProblems(funnels),
  };
  if (result.problems.length || !apply) return result;

  const added = { funnels: 0, pages: 0, versions: 0, redirects: 0 };
  await withTransaction(async () => {
    const tx = db();
    for (const s of sites) {
      const r = await tx`
        INSERT INTO website.funnel (id, slug, name, language, settings)
        VALUES (${s.id}, ${funnelSlug(s.base_path as string)!}, ${s.name}, ${s.language}, ${tx.json(s.settings as never)})
        ON CONFLICT (id) DO NOTHING`;
      added.funnels += r.count;
    }
    for (const p of pages) {
      const r = await tx`
        INSERT INTO website.page (id, funnel_id, position, name, path, kind, active_version_id)
        VALUES (${p.id}, ${p.site_id}, ${p.position}, ${p.name}, ${livePath(p.path, p.route_path)}, ${p.kind}, ${p.active_version_id})
        ON CONFLICT (id) DO NOTHING`;
      added.pages += r.count;
    }
    const versions = await tx`
      SELECT v.id, v.page_id, v.variant, v.project, v.html, v.css, v.status, v.published_at
      FROM sales.page_version v JOIN sales.site_page p ON p.id = v.page_id
      JOIN sales.site s ON s.id = p.site_id
      WHERE s.domain = ${PUBLIC_HOST} AND v.status IN ('published','draft')`;
    for (const v of versions) {
      const r = await tx`
        INSERT INTO website.page_version (id, page_id, variant, project, html, css, status, published_at)
        VALUES (${v.id}, ${v.page_id}, ${v.variant}, ${tx.json(v.project as never)}, ${v.html}, ${v.css}, ${v.status}, ${v.published_at})
        ON CONFLICT (id) DO NOTHING`;
      added.versions += r.count;
    }
    for (const x of redirects) {
      const r = await tx`
        INSERT INTO website.redirect (from_path, to_path) VALUES (${x.path}, ${x.redirect_to})
        ON CONFLICT (from_path) DO NOTHING`;
      added.redirects += r.count;
    }
  });
  return { ...result, added };
}
