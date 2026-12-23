import { db } from "../sales/sql.ts";
import {
  isWebsitePagePath,
  PUBLIC_HOST,
  websitePath,
} from "../sales/sites/host.ts";
import { normalizePath } from "../sales/sites/model.ts";
import { pageResponse, resolve } from "../sales/sites/serve.ts";
import { addChromeMounts, variantFor } from "./chrome.ts";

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
      funnel: { id: string; name: string; language: "en" | "zh" };
      settings: unknown;
      html: string;
      css: string;
      // Set when the author's page is a whole HTML document ("whole page" block).
      code: string | null;
      // The CRM's custom values ({{key}}), for a caller that renders html itself.
      values: Record<string, string>;
      // The funnel's live steps, in order.
      steps: WebsiteStep[];
      // Only with render: the finished HTML document the CRM would serve, and
      // the headers that must go with it (CSP, robots).
      document?: { html: string; headers: Record<string, string> };
    }
  | { kind: "redirect"; to: string }
  | { kind: "not_found" };

// The live page behind a thelead.io path. Reads the CRM's own published pages
// (the Sites editor), by the path they are published at. Only the paths the
// website serves from here are answered: /certifications/<slug> and
// /programmes-events/<slug>; any other path is not_found.
export async function resolveWebsitePage(
  rawPath: string,
  opts: { render?: boolean } = {},
): Promise<WebsitePage> {
  const path = normalizePath(rawPath);
  if (!isWebsitePagePath(path)) return { kind: "not_found" };
  const r = await resolve(PUBLIC_HOST, path);
  if (r.kind === "redirect") return { kind: "redirect", to: websitePath(r.to) };
  if (r.kind !== "page") return { kind: "not_found" };

  const sql = db();
  const [meta] = await sql`
    SELECT p.kind, s.name FROM sales.site_page p JOIN sales.site s ON s.id = p.site_id
    WHERE p.id = ${r.pageId}`;
  const stepRows = await sql`
    SELECT p.id, p.position, p.kind, p.name, rt.path
    FROM sales.site_page p
    JOIN sales.site_route rt ON rt.page_id = p.id AND rt.domain = ${PUBLIC_HOST}
    WHERE p.site_id = ${r.site.id} AND p.active_version_id IS NOT NULL
    ORDER BY p.position`;
  const out: WebsitePage = {
    kind: "page",
    pageId: r.pageId,
    path: websitePath(r.path ?? path),
    pageKind: meta?.kind ?? "page",
    funnel: {
      id: r.site.id,
      name: meta?.name ?? "",
      language: r.site.language,
    },
    settings: r.site.settings,
    html: r.html,
    css: r.css,
    code: r.code ?? null,
    values: Object.fromEntries(r.values ?? []),
    steps: stepRows.map((s) => ({
      pageId: s.id as string,
      position: s.position as number,
      kind: s.kind as WebsiteStep["kind"],
      name: s.name as string,
      path: websitePath(s.path as string),
    })),
  };
  if (opts.render) {
    const res = pageResponse(r);
    const headers: Record<string, string> = {};
    for (const k of ["content-security-policy", "x-robots-tag"]) {
      const v = res.headers.get(k);
      if (v) headers[k] = v;
    }
    out.document = {
      html: addChromeMounts(await res.text(), variantFor(out.pageKind), {
        header: !(r.code && r.codeOwnHeader),
      }),
      headers,
    };
  }
  return out;
}

// Live landing pages for the website's sitemap: published landing steps of funnels that are not
// noindex, on the paths the website serves from here.
export async function websiteSitemapPaths(): Promise<string[]> {
  const rows = await db()`
    SELECT rt.path
    FROM sales.site_page p
    JOIN sales.site s ON s.id = p.site_id
    JOIN sales.site_route rt ON rt.page_id = p.id AND rt.domain = ${PUBLIC_HOST}
    JOIN sales.page_version v ON v.id = p.active_version_id AND v.status = 'published'
    WHERE p.kind = 'page' AND COALESCE(s.settings #>> '{seo,noindex}', 'false') <> 'true'
    ORDER BY rt.path`;
  return rows
    .map((r) => r.path as string)
    .filter(isWebsitePagePath)
    .map(websitePath);
}
