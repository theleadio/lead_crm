// Pure host/path decisions, shared by proxy.ts and the serving code. No DB
// or Next imports: the proxy must stay light.
export const PUBLIC_HOST = "ai.thelead.io";

// The host to show people (and link to) for a site stored under PUBLIC_HOST.
// The database still keys sites by "ai.thelead.io"; the pages are public on
// thelead.io, so that is the name staff see in the editor.
export const shownHost = (domain: string): string =>
  domain === PUBLIC_HOST ? "thelead.io" : domain;

// The marketing website proxies /certifications/, /site/ and /api/site/* to
// the public host, so the browser sends Origin/Referer of these hosts.
export const WEBSITE_HOSTS = ["thelead.io", "www.thelead.io"];
export const WEBSITE_CERT_PREFIX = "/certifications/";
// Paths the website serves from this app: certification courses, and Mastery,
// workshops and free AI events.
export const WEBSITE_PAGE_PREFIXES = [
  WEBSITE_CERT_PREFIX,
  "/programmes-events/",
];
export const isWebsitePagePath = (path: string): boolean =>
  WEBSITE_PAGE_PREFIXES.some((p) => path.startsWith(p));
// thelead.io uses a trailing slash on every page (Astro trailingSlash "always"),
// so every path the website sees from here (page paths, step paths, canonical,
// the thank-you return URL, redirects) ends with "/". The CRM stores and
// matches paths without it; normalizePath accepts both on the way in.
export const websitePath = (path: string): string =>
  isWebsitePagePath(path) && !path.endsWith("/") ? `${path}/` : path;
export const isWebsiteHost = (host: string): boolean =>
  WEBSITE_HOSTS.includes(host.toLowerCase().replace(/:\d+$/, ""));

export function isPublicHost(host: string): boolean {
  const h = host.toLowerCase().replace(/:\d+$/, "");
  return h === PUBLIC_HOST || h === "site.localhost";
}

// The order form's own API (class facts, coupon, checkout) answers on the
// public host, and also on any host named in SITE_API_TEST_HOSTS (comma list,
// empty by default). That lets the editor preview on the CRM host be tested
// end to end before the public host points here. It only widens those three
// routes; it never makes the CRM host serve public pages. Unset it after.
export function isSiteApiHost(
  host: string,
  env: Record<string, string | undefined> = {},
): boolean {
  if (isRenderHost(host, env)) return true;
  const h = host.toLowerCase().replace(/:\d+$/, "");
  return (env.SITE_API_TEST_HOSTS ?? "")
    .split(",")
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean)
    .includes(h);
}

// Hosts that serve the public pages themselves: the public host, plus any host
// in SITE_RENDER_TEST_HOSTS (comma list, empty by default). That lets a website
// deploy preview be pointed at a dedicated test host before ai.thelead.io moves
// here. Use a dedicated host only: on a listed host the whole app is replaced by
// the public pages, so never list crm.thelead.io. Unset it after testing.
export function isRenderHost(
  host: string,
  env: Record<string, string | undefined> = {},
): boolean {
  if (isPublicHost(host)) return true;
  const h = host.toLowerCase().replace(/:\d+$/, "");
  return (env.SITE_RENDER_TEST_HOSTS ?? "")
    .split(",")
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean)
    .includes(h);
}

// The host a request was addressed to. Behind a proxy (the marketing website's
// /certifications/* rewrite) the browser-facing host arrives in X-Forwarded-Host
// while Host may be the upstream one. Prefer a forwarded or direct host that is
// a render/API host, so either header can carry it; otherwise fall back to Host.
// Matching is only widening what the lists already allow, never the app host.
export function requestHost(
  headers: { get(name: string): string | null },
  env: Record<string, string | undefined> = {},
): string {
  const host = headers.get("host") ?? "";
  const fwd = (headers.get("x-forwarded-host") ?? "").split(",")[0].trim();
  for (const h of [fwd, host]) {
    if (h && (isRenderHost(h, env) || isSiteApiHost(h, env))) return h;
  }
  return host;
}

export type Route =
  | { action: "pass" } // public host, served as is (static runtime, site API, _next)
  | { action: "rewrite"; to: string }
  | { action: "notfound" }
  | { action: "app" }; // app host: session refresh and sign-in redirect

// Exactly what the public host serves outside the render route.
const PASS = [
  /^\/api\/site\/(form|checkout|view)$/,
  /^\/api\/site\/class\/[A-Za-z0-9_.-]+$/,
  /^\/api\/site\/embed\/[0-9a-fA-F-]{36}\/[A-Za-z0-9_-]{1,80}$/,
  /^\/site\/runtime\.(js|css)$/,
  /^\/_next\//,
];

// Decode once, refuse (null) anything that could be a traversal or smuggle a
// separator: undecodable, backslash, encoded slash, control chars, ".." segment.
function normalise(raw: string): string | null {
  if (/%(2f|5c)/i.test(raw)) return null;
  let p: string;
  try {
    p = decodeURIComponent(raw);
  } catch {
    return null;
  }
  if (/[\\\u0000-\u001f\u007f]/.test(p) || p.split("/").includes(".."))
    return null;
  return p.replace(/\/+/g, "/");
}

export function routeFor(
  host: string,
  path: string,
  env: Record<string, string | undefined> = {},
): Route {
  const p = normalise(path);
  if (p === null) return { action: "notfound" };
  // The render route never answers a direct request, on either host.
  const lower = p.toLowerCase();
  if (lower === "/site-render" || lower.startsWith("/site-render/"))
    return { action: "notfound" };
  if (isRenderHost(host, env)) {
    if (PASS.some((r) => r.test(p))) return { action: "pass" };
    return { action: "rewrite", to: `/site-render${p === "/" ? "" : p}` };
  }
  return { action: "app" };
}

// Where an unlisted old ai.thelead.io path lands.
export const OLD_LINK_FALLBACK = "https://thelead.io/";

// Carry the visitor's query string (UTM tags, fbclid) onto a redirect target,
// after any query the target already has and before its #fragment.
export function withQuery(to: string, search: string): string {
  const q = search.replace(/^\?/, "");
  if (!q) return to;
  const i = to.indexOf("#");
  const [base, hash] = i < 0 ? [to, ""] : [to.slice(0, i), to.slice(i)];
  return `${base}${base.includes("?") ? "&" : "?"}${q}${hash}`;
}
