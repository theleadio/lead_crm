import { db } from "../sales/sql.ts";
import { loadValues } from "../sales/sites/custom-values.ts";
import { fullPageCode } from "../sales/sites/embed.ts";
import { normalizePath } from "../sales/sites/model.ts";
import { pageResponse, toSite } from "../sales/sites/serve.ts";

export type WebsiteStep = {
  pageId: string;
  position: number;
  kind: "page" | "checkout" | "thank_you";
  name: string;
  path: string;
};

export type WebsitePage =
  | {
      kind: "page";
      pageId: string;
      path: string;
      pageKind: "page" | "checkout" | "thank_you";
      funnel: { id: string; slug: string; name: string; language: "en" | "zh" };
      settings: unknown;
      html: string;
      css: string;
      // Set when the author's page is a whole HTML document ("whole page" block).
      code: string | null;
      // Custom values ({{key}}) already applied to html by the CRM when `document` is built.
      values: Record<string, string>;
      steps: WebsiteStep[];
      // Only with ?render=1: the finished HTML document the CRM would serve,
      // and the headers that must go with it (CSP, robots).
      document?: { html: string; headers: Record<string, string> };
    }
  | { kind: "redirect"; to: string }
  | { kind: "not_found" };

// The live page for a public path (a path on thelead.io, e.g.
// /certifications/claude-ai-mastery). A page is live when its active version is
// published; a retired path in website.redirect answers a redirect.
export async function resolveWebsitePage(
  rawPath: string,
  opts: { render?: boolean } = {},
): Promise<WebsitePage> {
  const path = normalizePath(rawPath);
  const sql = db();
  const [red] = await sql`SELECT to_path FROM website.redirect WHERE from_path = ${path}`;
  if (red) return { kind: "redirect", to: red.to_path as string };

  const [p] = await sql`
    SELECT p.id, p.path, p.kind, v.html, v.css, v.project,
           f.id AS funnel_id, f.slug, f.name, f.language, f.settings
    FROM website.page p
    JOIN website.page_version v ON v.id = p.active_version_id AND v.status = 'published'
    JOIN website.funnel f ON f.id = p.funnel_id
    WHERE p.path = ${path}`;
  if (!p) return { kind: "not_found" };

  const stepRows = await sql`
    SELECT id, position, kind, name, path FROM website.page
    WHERE funnel_id = ${p.funnel_id} AND active_version_id IS NOT NULL
    ORDER BY position`;
  const values = await loadValues();
  const out: WebsitePage = {
    kind: "page",
    pageId: p.id,
    path: p.path,
    pageKind: p.kind,
    funnel: { id: p.funnel_id, slug: p.slug, name: p.name, language: p.language },
    settings: p.settings,
    html: p.html,
    css: p.css,
    code: fullPageCode(p.project),
    values: Object.fromEntries(values),
    steps: stepRows.map((s) => ({
      pageId: s.id as string,
      position: s.position as number,
      kind: s.kind as WebsiteStep["kind"],
      name: s.name as string,
      path: s.path as string,
    })),
  };
  if (opts.render) {
    const res = pageResponse({
      kind: "page",
      pageId: p.id,
      html: p.html,
      css: p.css,
      site: toSite({
        id: p.funnel_id,
        domain: "thelead.io",
        language: p.language,
        settings: p.settings,
      }),
      values,
      code: out.code,
      path: p.path,
    });
    const headers: Record<string, string> = {};
    for (const k of ["content-security-policy", "x-robots-tag"]) {
      const v = res.headers.get(k);
      if (v) headers[k] = v;
    }
    out.document = { html: await res.text(), headers };
  }
  return out;
}
