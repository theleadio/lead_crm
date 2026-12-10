// Pure host/path decisions, shared by proxy.ts and the serving code. No DB
// or Next imports: the proxy must stay light.
export const PUBLIC_HOST = "ai.thelead.io";

// The marketing website proxies /certifications/, /site/ and /api/site/* to
// the public host, so the browser sends Origin/Referer of these hosts.
export const WEBSITE_HOSTS = ["thelead.io", "www.thelead.io"];
export const WEBSITE_CERT_PREFIX = "/certifications/";
export const isWebsiteHost = (host: string): boolean => WEBSITE_HOSTS.includes(host.toLowerCase().replace(/:\d+$/, ""));

export function isPublicHost(host: string): boolean {
  const h = host.toLowerCase().replace(/:\d+$/, "");
  return h === PUBLIC_HOST || h === "site.localhost";
}

// The order form's own API (class facts, coupon, checkout) answers on the
// public host, and also on any host named in SITE_API_TEST_HOSTS (comma list,
// empty by default). That lets the editor preview on the CRM host be tested
// end to end before the public host points here. It only widens those three
// routes; it never makes the CRM host serve public pages. Unset it after.
export function isSiteApiHost(host: string, env: Record<string, string | undefined> = {}): boolean {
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
export function isRenderHost(host: string, env: Record<string, string | undefined> = {}): boolean {
  if (isPublicHost(host)) return true;
  const h = host.toLowerCase().replace(/:\d+$/, "");
  return (env.SITE_RENDER_TEST_HOSTS ?? "")
    .split(",")
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean)
    .includes(h);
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
  if (/[\\\u0000-\u001f\u007f]/.test(p) || p.split("/").includes("..")) return null;
  return p.replace(/\/+/g, "/");
}

export function routeFor(host: string, path: string, env: Record<string, string | undefined> = {}): Route {
  const p = normalise(path);
  if (p === null) return { action: "notfound" };
  // The render route never answers a direct request, on either host.
  const lower = p.toLowerCase();
  if (lower === "/site-render" || lower.startsWith("/site-render/")) return { action: "notfound" };
  if (isRenderHost(host, env)) {
    if (PASS.some((r) => r.test(p))) return { action: "pass" };
    return { action: "rewrite", to: `/site-render${p === "/" ? "" : p}` };
  }
  return { action: "app" };
}
