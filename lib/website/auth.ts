import { readCapped } from "../sales/sites/public-request.ts";
import { canonicalPathWithQuery, verifyWebsiteRequest } from "./signature.ts";

// Reads and verifies a signed call from the Astro site. Returns the raw body
// when the signature is good, or the Response to send back. An unset secret
// answers 503, never "open".
export async function readSigned(
  req: Request,
  maxBytes: number,
  env: Record<string, string | undefined> = process.env,
): Promise<{ ok: true; body: string } | { ok: false; res: Response }> {
  if (!env.WEBSITE_API_SECRET)
    return {
      ok: false,
      res: Response.json({ error: "unavailable" }, { status: 503 }),
    };
  const body =
    req.method === "GET" || req.method === "HEAD"
      ? ""
      : await readCapped(req, maxBytes);
  if (body === null)
    return {
      ok: false,
      res: new Response("Payload too large", { status: 413 }),
    };
  const url = new URL(req.url);
  // The signed path is the normalized one (sorted, re-encoded query). The path
  // with the query exactly as received is also accepted, so a sender that has
  // not switched yet keeps working; drop that once Astro signs the normalized form.
  const check = (pathWithQuery: string) =>
    verifyWebsiteRequest(
      {
        method: req.method,
        pathWithQuery,
        body,
        timestamp: req.headers.get("x-lead-timestamp"),
        signature: req.headers.get("x-lead-signature"),
      },
      env.WEBSITE_API_SECRET,
    );
  const normalized = canonicalPathWithQuery(url.pathname, url.search);
  const good = check(normalized) || check(url.pathname + url.search);
  if (!good) {
    // Never the secret or the signature: only what the CRM received, so a
    // mismatch between what each side signs can be seen. Query is capped.
    console.warn(
      `website api: bad signature ${req.method} pathname=${url.pathname} search=${url.search.slice(0, 200)} normalized=${normalized.slice(0, 250)}`,
    );
    return {
      ok: false,
      res: Response.json({ error: "bad_signature" }, { status: 401 }),
    };
  }
  return { ok: true, body };
}
