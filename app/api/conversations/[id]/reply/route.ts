import type { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, forbidden, validationError } from "@/lib/api/errors";
import { getCurrentUser } from "@/lib/auth/current-user";
import { mayUseInbox } from "@/lib/inbox/service";
import { replyResponse } from "@/lib/api/whatsapp-reply";
import { sendInboxReply, watiFromEnv } from "@/lib/wati/send";
import { whatChimpFromEnv } from "@/lib/whatchimp/client";

const bodySchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, "Write the reply first")
    .max(4000, "Keep it under 4,000 characters"),
});

// POST /api/conversations/:id/reply — a WhatsApp reply from the inbox,
// through WATI or WhatChimp, whichever the chat's number is on
// (lib/wati/send.ts). Free text inside the 24-hour window only. 503 until one
// of them is set up.
export async function POST(
  request: NextRequest,
  ctx: RouteContext<"/api/conversations/[id]/reply">,
) {
  const viewer = await getCurrentUser();
  if (!viewer) return apiError(401, "unauthenticated", "Sign in to continue.");
  if (!(await mayUseInbox(viewer)))
    return forbidden(viewer, request, {
      what: "the inbox",
      resource: "conversation",
    });
  const opts = { wati: watiFromEnv(), whatchimp: whatChimpFromEnv() };
  if (!opts.wati && !opts.whatchimp)
    return apiError(503, "not_configured", "WhatsApp sending isn't set up.");
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error);
  const { id } = await ctx.params;
  const r = await sendInboxReply(opts, viewer, id, parsed.data.text);
  return replyResponse(r);
}
