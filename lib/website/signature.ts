import { createHmac, timingSafeEqual } from "node:crypto";

// Server-to-server signing for the Astro site (thelead.io) calling /api/website/*.
// Same scheme as the LMS notices (lib/sales/lms/send.ts) but the signed text also
// binds the method and the path with its query, so a signed GET for one page can
// not be replayed against another route:
//
//   X-Lead-Timestamp: <unix seconds>
//   X-Lead-Signature: v1=<hex HMAC-SHA256 of "<timestamp>.<METHOD>.<path?query>.<raw body>">
//
// The secret is WEBSITE_API_SECRET (shared with the Astro site's server only,
// never sent to a browser). A GET has an empty body.

export const WEBSITE_SIGNATURE_TOLERANCE_SECONDS = 300;

// The text both sides sign for the path: the pathname, then the query with its
// parameters sorted by name and written the way URLSearchParams writes them
// (so "/" in a value becomes %2F, and a space becomes "+"). No "?" when there is
// no query. This does not depend on how a proxy or the CDN re-writes the query
// string on the way in. Sender side, in JS:
//   const sp = new URLSearchParams(url.search); sp.sort();
//   const signedPath = url.pathname + (sp.size ? `?${sp}` : "");
export function canonicalPathWithQuery(
  pathname: string,
  search: string,
): string {
  const sp = new URLSearchParams(search);
  sp.sort();
  const q = sp.toString();
  return pathname + (q ? `?${q}` : "");
}

export function signWebsiteRequest(
  method: string,
  pathWithQuery: string,
  body: string,
  secret: string,
  timestamp: number,
): string {
  const text = `${timestamp}.${method.toUpperCase()}.${pathWithQuery}.${body}`;
  return `v1=${createHmac("sha256", secret).update(text, "utf8").digest("hex")}`;
}

export function verifyWebsiteRequest(
  req: {
    method: string;
    pathWithQuery: string;
    body: string;
    timestamp: string | null;
    signature: string | null;
  },
  secret: string | undefined,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): boolean {
  if (!secret || secret.length < 16 || !req.timestamp || !req.signature)
    return false;
  const ts = Number.parseInt(req.timestamp, 10);
  if (!Number.isFinite(ts) || String(ts) !== req.timestamp.trim()) return false;
  if (Math.abs(nowSeconds - ts) > WEBSITE_SIGNATURE_TOLERANCE_SECONDS)
    return false;
  const expected = Buffer.from(
    signWebsiteRequest(req.method, req.pathWithQuery, req.body, secret, ts),
  );
  const given = Buffer.from(req.signature.trim());
  return given.length === expected.length && timingSafeEqual(given, expected);
}
