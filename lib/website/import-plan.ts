import { normalizePath } from "../sales/sites/model.ts";

// Pure helpers for scripts/website-import.ts (copy of the CRM's Sites funnels
// into the website schema), so the mapping is tested without a database.

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const PATH =
  /^\/([a-z0-9]+(-[a-z0-9]+)*)(\/[a-z0-9]+(-[a-z0-9]+)*){0,4}$/;

// A funnel's slug is the last segment of its base path (/certifications/claude-ai-mastery
// gives claude-ai-mastery). Returns null when that is not a valid slug.
export function funnelSlug(basePath: string): string | null {
  const last = normalizePath(basePath).split("/").filter(Boolean).pop() ?? "";
  return SLUG.test(last) ? last : null;
}

// The live address of a page: its route when it has one, else its own path.
export function livePath(
  pagePath: string,
  routePath: string | null | undefined,
): string {
  return normalizePath(routePath || pagePath);
}

export const validPagePath = (p: string): boolean => PATH.test(p);

export type PlanFunnel = { id: string; basePath: string; pages: { id: string; path: string }[] };

// Problems that stop the import before anything is written: a slug that is
// not valid, two funnels with the same slug, or two pages on one path.
export function planProblems(funnels: PlanFunnel[]): string[] {
  const out: string[] = [];
  const slugs = new Map<string, string>();
  const paths = new Map<string, string>();
  for (const f of funnels) {
    const slug = funnelSlug(f.basePath);
    if (!slug) out.push(`funnel ${f.id}: base path "${f.basePath}" gives no valid slug`);
    else if (slugs.has(slug)) out.push(`funnel ${f.id}: slug "${slug}" is also used by funnel ${slugs.get(slug)}`);
    else slugs.set(slug, f.id);
    for (const p of f.pages) {
      if (!validPagePath(p.path)) out.push(`page ${p.id}: path "${p.path}" is not a valid public path`);
      else if (paths.has(p.path)) out.push(`page ${p.id}: path "${p.path}" is also used by page ${paths.get(p.path)}`);
      else paths.set(p.path, p.id);
    }
  }
  return out;
}
