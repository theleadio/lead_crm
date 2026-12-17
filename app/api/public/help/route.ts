import type { NextRequest } from "next/server";
import { apiError, validationError } from "@/lib/api/errors";
import { originAllowed, requestIp, withCors } from "@/lib/public/guard";
import {
  helpCategories,
  helpFormSchema,
  isHelpFormConfigured,
  MAX_SUPPORT_FILE_BYTES,
  submitHelpForm,
  supportClassOptions,
  type SupportFile,
} from "@/lib/public/help";

// POST /api/public/help: the help form for the LEAD website (moved from
// lead_sales with migration 019). Open to anyone (decided 4 Nov), so it is
// guarded by an origin allow-list, rate limits and, once one is chosen, a
// CAPTCHA (lib/public/help.ts). No API key: it creates no lead and no deal.
//
// Send JSON, or multipart/form-data when a file goes with it (field "file":
// a photo or PDF up to 5MB). Student support (migration 035) adds the
// categories certificate_request and login_access and the fields classId,
// certificateName and consent; GET /api/public/help lists the categories and
// the classes to pick from.
//
// 201 { reference } on success (200 for a repeat of the same key);
// 400 bad body or CAPTCHA; 403 origin; 404 unknown category; 429 too many;
// 503 not configured. Logs never carry the body.

const env = () => process.env as Record<string, string | undefined>;

export async function OPTIONS(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (!originAllowed(env(), origin))
    return apiError(403, "origin_not_allowed", "Origin not allowed.");
  return withCors(env(), origin, new Response(null, { status: 204 }), {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "600",
  });
}

// GET /api/public/help: what the form's pickers need. No personal data: the
// same course names, class codes and dates the public schedule shows.
export async function GET(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (!originAllowed(env(), origin))
    return apiError(403, "origin_not_allowed", "Origin not allowed.");
  const [categories, courses] = await Promise.all([
    helpCategories("en"),
    supportClassOptions(),
  ]);
  return withCors(env(), origin, Response.json({ categories, courses }));
}

export async function POST(request: NextRequest) {
  const e = env();
  const origin = request.headers.get("origin");
  const reply = (res: Response) => withCors(e, origin, res);
  if (!originAllowed(e, origin))
    return apiError(403, "origin_not_allowed", "Origin not allowed.");
  if (!isHelpFormConfigured(e))
    return reply(
      apiError(503, "not_configured", "The help form is not configured."),
    );

  let body: unknown;
  let file: SupportFile | null = null;
  try {
    if (request.headers.get("content-type")?.startsWith("multipart/")) {
      const form = await request.formData();
      const f = form.get("file");
      if (f instanceof File && f.size > 0) {
        if (f.size > MAX_SUPPORT_FILE_BYTES)
          return reply(
            apiError(400, "file_too_large", "That file is over 5MB."),
          );
        file = { bytes: new Uint8Array(await f.arrayBuffer()) };
      }
      body = Object.fromEntries(
        [...form.entries()].filter(([, v]) => typeof v === "string"),
      );
    } else body = await request.json();
  } catch {
    return reply(apiError(400, "bad_body", "Send JSON or a form."));
  }
  const parsed = helpFormSchema.safeParse(body);
  if (!parsed.success) return reply(validationError(parsed.error));

  try {
    const r = await submitHelpForm(parsed.data, {
      ip: requestIp(request.headers),
      env: e,
      file,
    });
    switch (r.kind) {
      case "created":
        return reply(
          Response.json(
            { reference: r.reference },
            { status: r.replayed ? 200 : 201 },
          ),
        );
      case "rate_limited":
        return reply(
          apiError(429, "rate_limited", "Too many requests. Try again later."),
        );
      case "captcha_failed":
        return reply(apiError(400, "captcha_failed", "Please try again."));
      case "unknown_category":
        return reply(apiError(404, "unknown_category", "Unknown category."));
      case "unknown_class":
        return reply(apiError(404, "unknown_class", "Unknown class."));
      case "bad_file":
        return reply(apiError(400, "bad_file", r.message));
    }
  } catch (err) {
    console.error(
      "help form failed:",
      err instanceof Error ? err.message : String(err),
    );
    return reply(apiError(500, "server_error", "Something went wrong."));
  }
}
