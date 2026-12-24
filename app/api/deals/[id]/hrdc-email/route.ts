import type { NextRequest } from "next/server";
import { z } from "zod";
import {
  apiError,
  forbidden,
  readIfMatch,
  validationError,
} from "@/lib/api/errors";
import { getCurrentUser } from "@/lib/auth/current-user";
import { hrdcEmailDraft, sendHrdcEmail } from "@/lib/deals/hrdc-send";
import { dealNotFound } from "@/lib/deals/write-response";

// The HRDC grant email. GET is the filled-in draft, POST sends it.
type Ctx = RouteContext<"/api/deals/[id]/hrdc-email">;
const WHAT = { what: "send HRDC emails", resource: "deal" };

const line = z
  .string()
  .trim()
  .max(300)
  .regex(/^[^\r\n]*$/, "Keep this on one line");
const bodySchema = z.strictObject({
  name: line,
  programme: line,
  programmeCode: line,
  submitBy: z.string().max(10),
  trainingDate: z.string().max(10),
  // A page opened before 24 Dec 2026 sends neither of these two.
  trainingEnd: z.string().max(10).default(""),
  subject: line.nullable().default(null),
  participants: z.string().trim().max(5000),
  claudeNote: z.boolean(),
  ask: z.enum(["grant_id", "details"]),
  message: z.string().max(10000).nullable(),
});

export async function GET(request: NextRequest, ctx: Ctx) {
  const viewer = await getCurrentUser();
  if (!viewer) return apiError(401, "unauthenticated", "Sign in to continue.");
  const r = await hrdcEmailDraft((await ctx.params).id, viewer);
  if (r.kind === "forbidden") return forbidden(viewer, request, WHAT);
  if (r.kind === "not_found") return dealNotFound();
  return Response.json({
    to: r.to,
    quotationLink: r.quotationLink,
    userGuide: r.userGuide,
    fields: r.fields,
    missing: r.missing,
  });
}

export async function POST(request: NextRequest, ctx: Ctx) {
  const viewer = await getCurrentUser();
  if (!viewer) return apiError(401, "unauthenticated", "Sign in to continue.");
  const ifMatch = readIfMatch(request);
  if (ifMatch === null)
    return apiError(
      428,
      "precondition_required",
      "Reload this deal and try again.",
    );
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error);
  const r = await sendHrdcEmail(
    (await ctx.params).id,
    parsed.data,
    ifMatch,
    viewer,
  );
  switch (r.kind) {
    case "sent":
      return Response.json({ ok: true });
    case "forbidden":
      return forbidden(viewer, request, WHAT);
    case "not_found":
      return dealNotFound();
    case "stale":
      return apiError(
        409,
        "stale_edit",
        "This deal changed while you were writing. Close this, check the deal, then open it again.",
      );
    case "invalid":
      return apiError(422, "invalid", r.message);
    case "not_configured":
      return apiError(503, "not_configured", "Email sending isn't set up.");
    case "send_failed":
      return apiError(
        502,
        "send_failed",
        "The email service didn't confirm it. Press Send again without changing anything: it can't go out twice.",
      );
    case "maybe_sent":
      return apiError(
        409,
        "maybe_sent",
        "An earlier try may already have gone out. Ask the company if they got it. To send again, save any change on the deal first.",
      );
  }
}
