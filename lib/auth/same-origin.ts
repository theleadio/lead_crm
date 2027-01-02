// Cross-site request guard for the staff API (review of 12 Dec 2026).
//
// The session cookie is SameSite=Lax, which stops other *sites* from sending
// it, but every *.thelead.io host counts as the same site as crm.thelead.io:
// thelead.io itself, ai.thelead.io and any marketing page on them. A script on
// one of those pages could POST to /api/users (add a super admin) or any other
// staff route, and the browser would attach a signed-in staff member's cookie.
// The routes accept JSON sent as text/plain, so no CORS preflight stops it.
//
// So a write to a staff route must come from the CRM's own pages. Browsers tell
// us where a request came from in Sec-Fetch-Site (all current browsers) and in
// Origin (every cross-origin POST). Calls with neither header (curl, servers,
// cron jobs) are not browsers carrying someone's cookie, so they pass and the
// route's own session check decides. Pure, so tests can import it without Next.

const UNSAFE = new Set(["POST", "PUT", "PATCH", "DELETE"]);

// Routes that other sites call on purpose. Each authenticates itself without a
// staff session: an API key, a signature, a token in the address, or nothing
// to steal (the public order form, unsubscribe links in emails).
const OPEN = [
  /^\/api\/public\//,
  /^\/api\/site\//,
  /^\/api\/website\//,
  /^\/api\/webhooks\//,
  /^\/api\/email\/unsubscribe\/?$/,
  /^\/api\/sync\/participants\/?$/,
  // Claude's servers (lib/mcp): a bearer token or a one-time code, no cookie.
  /^\/api\/mcp\/?$/,
  /^\/auth\/claude\/(token|register)\/?$/,
];

// Only the staff API and the sign-in routes. Page forms use Server Actions,
// which Next.js already refuses from another origin.
export function needsSameOrigin(method: string, pathname: string): boolean {
  if (!UNSAFE.has(method.toUpperCase())) return false;
  if (!pathname.startsWith("/api/") && !pathname.startsWith("/auth/"))
    return false;
  return !OPEN.some((r) => r.test(pathname));
}

const hostOf = (h: string | null | undefined): string =>
  (h ?? "").split(",")[0].trim().toLowerCase();

// True when the request should be refused: a browser told us it came from
// another origin. `hosts` are the names this request was addressed to (Host
// and X-Forwarded-Host), any of which counts as our own.
export function crossSiteWrite(
  method: string,
  pathname: string,
  headers: { get(name: string): string | null },
): boolean {
  if (!needsSameOrigin(method, pathname)) return false;
  const site = headers.get("sec-fetch-site")?.trim().toLowerCase();
  // "none" = typed in the address bar or a bookmark; never a script.
  if (site === "same-origin" || site === "none") return false;
  if (site === "same-site" || site === "cross-site") return true;
  const origin = headers.get("origin");
  if (origin === null) return false; // not a browser, or a same-origin GET-style form
  if (origin === "null") return true; // sandboxed frame or file: page
  let from: string;
  try {
    from = new URL(origin).host.toLowerCase();
  } catch {
    return true;
  }
  const own = [
    hostOf(headers.get("host")),
    hostOf(headers.get("x-forwarded-host")),
  ];
  return !own.includes(from);
}
