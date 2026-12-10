import { readCapped } from "../sales/sites/public-request.ts";
import { verifyWebsiteRequest } from "./signature.ts";

// Reads and verifies a signed call from the Astro site. Returns the raw body
// when the signature is good, or the Response to send back. An unset secret
// answers 503, never "open".
export async function readSigned(
  req: Request,
  maxBytes: number,
  env: Record<string, string | undefined> = process.env,
): Promise<{ ok: true; body: string } | { ok: false; res: Response }> {
  if (!env.WEBSITE_API_SECRET)
    return { ok: false, res: Response.json({ error: "unavailable" }, { status: 503 }) };
  const body = req.method === "GET" || req.method === "HEAD" ? "" : await readCapped(req, maxBytes);
  if (body === null)
    return { ok: false, res: new Response("Payload too large", { status: 413 }) };
  const url = new URL(req.url);
  const good = verifyWebsiteRequest(
    {
      method: req.method,
      pathWithQuery: url.pathname + url.search,
      body,
      timestamp: req.headers.get("x-lead-timestamp"),
      signature: req.headers.get("x-lead-signature"),
    },
    env.WEBSITE_API_SECRET,
  );
  if (!good)
    return { ok: false, res: Response.json({ error: "bad_signature" }, { status: 401 }) };
  return { ok: true, body };
}
