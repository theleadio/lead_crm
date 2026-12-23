import { requirePermission, type Viewer } from "../auth/permissions.ts";
import { db } from "../sql.ts";
import {
  isWebsitePagePath,
  shownHost,
  websitePath,
} from "../sales/sites/host.ts";

// The public address staff send to a customer: thelead.io for the pages the
// website serves, the stored host for any other path.
export function landingPageUrl(domain: string, path: string): string {
  const host = isWebsitePagePath(path) ? shownHost(domain) : domain;
  return `https://${host}${websitePath(path)}`;
}

// The live landing pages that sell a class. The class code sits in the
// published order form (or sign-up form) of a funnel, usually on its payment
// step, so the link is the funnel's first live landing step; a funnel with no
// landing step gives the page that holds the form.
export async function classLandingPages(
  classCode: string,
  viewer: Viewer,
): Promise<string[]> {
  requirePermission(viewer, "class", "read");
  const rows = await db()`
    WITH live AS (
      SELECT p.id, p.site_id, p.kind, p.position, rt.domain, rt.path, v.project
      FROM sales.site_page p
      JOIN sales.page_version v ON v.id = p.active_version_id AND v.status = 'published'
      JOIN sales.site_route rt ON rt.page_id = p.id AND rt.redirect_to IS NULL
    ),
    sells AS (
      SELECT DISTINCT l.id, l.site_id
      FROM live l,
           jsonb_path_query(l.project,
             '$.** ? (@.type == "order" || @.type == "form").props.settings') s
      -- As orderClassCodes: a filled classCodes list replaces classCode.
      WHERE CASE WHEN jsonb_typeof(s -> 'classCodes') = 'array'
                  AND jsonb_array_length(s -> 'classCodes') > 0
                 THEN EXISTS (SELECT 1 FROM jsonb_array_elements_text(s -> 'classCodes') c
                              WHERE lower(trim(c)) = lower(${classCode}))
                 ELSE lower(trim(s ->> 'classCode')) = lower(${classCode}) END
    )
    SELECT DISTINCT ON (l.site_id) l.domain, l.path
    FROM live l JOIN sells s ON s.site_id = l.site_id
    WHERE l.kind = 'page' OR l.id = s.id
    ORDER BY l.site_id, (l.kind = 'page') DESC, l.position, l.path`;
  return rows
    .map((r) => landingPageUrl(r.domain as string, r.path as string))
    .sort();
}
