import type { NextRequest } from "next/server";
import {
  SESSION_COOKIE,
  readCookie,
  verifySession,
} from "./lib/auth/session.ts";
import { isGatedPath } from "./lib/auth/gated-routes.ts";
import { requestHost, routeFor } from "./lib/sales/sites/host.ts";

// Gates the CRM screens on a validly signed, unexpired session cookie
// (lib/auth/session.ts). No database call here: a deactivated user with a
// live cookie passes, and the CRM layout's getCurrentUser() turns them away.
// Permission checks (role, record ownership) are per-route in the API layer
// (spec Section 6), and every API route authenticates itself. Returning
// nothing lets the request through.
export async function proxy(request: NextRequest) {
  const { pathname } = new URL(request.url);
  // Public host first (sites and funnels on ai.thelead.io): marketing-authored
  // pages are served or rewritten here and must never meet a session cookie.
  const host = requestHost(request.headers, process.env);
  const route = routeFor(host, pathname, process.env);
  // TEMPORARY: echo routing facts for ?probe= requests (no cookies or auth).
  if (request.url.includes("probe=")) {
    const keep = [
      "host",
      "x-forwarded-host",
      "x-forwarded-proto",
      "x-forwarded-for",
      "forwarded",
      "x-nf-client-connection-ip",
      "x-nf-request-id",
      "x-original-host",
      "referer",
      "origin",
    ];
    const headers: Record<string, string | null> = {};
    for (const k of keep) headers[k] = request.headers.get(k);
    return new Response(
      JSON.stringify(
        {
          action: route.action,
          picked: host,
          path: pathname,
          url: request.url,
          headers,
        },
        null,
        1,
      ),
      {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        },
      },
    );
  }
  if (route.action === "notfound") return new Response(null, { status: 404 });
  if (route.action === "pass") return;
  if (route.action === "rewrite") {
    // Loaded only here: the tests import this file under plain Node, which
    // cannot resolve "next/server".
    const { NextResponse } = await import("next/server");
    const url = request.nextUrl.clone();
    url.pathname = route.to;
    return NextResponse.rewrite(url);
  }
  if (!isGatedPath(pathname)) return;
  const token = readCookie(request, SESSION_COOKIE);
  // A host that runs the proxy without the server's env (an edge runtime)
  // can't see SESSION_SECRET; then any cookie passes here instead of locking
  // everyone out. The layout and every API route verify it fully anyway.
  if (token && (!process.env.SESSION_SECRET || (await verifySession(token))))
    return;

  const signInUrl = new URL("/sign-in", request.url);
  signInUrl.searchParams.set("next", pathname);
  return Response.redirect(signInUrl);
}

// The proxy must see every path, because the public host (ai.thelead.io)
// serves its own pages at paths like /help or /register that the app host
// also uses. On the app host, paths that are not gated return straight away
// (isGatedPath), so public pages and the public API need no session check.
// Hiding a path from the proxy is not a security decision: the CRM and sales
// screens keep their own check in their layouts and every API route
// authenticates itself. The enquiry form authenticates its own submission
// with the public API key, server-side (§8.2).
export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
