import type { NextRequest } from "next/server";
import { apiError, forbidden } from "@/lib/api/errors";
import { getCurrentUser } from "@/lib/auth/current-user";
import { mayUseInbox } from "@/lib/inbox/service";
import { replyResponse } from "@/lib/api/whatsapp-reply";
import { retryFailedMessage, watiFromEnv } from "@/lib/wati/send";
import { whatChimpFromEnv } from "@/lib/whatchimp/client";

// POST /api/inbox/messages/:messageId/retry — "Try again" on a WhatsApp message
// that WATI or WhatChimp refused. Sends once per press (lib/wati/send.ts).
export async function POST(
  request: NextRequest,
  ctx: RouteContext<"/api/inbox/messages/[messageId]/retry">,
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
  const { messageId } = await ctx.params;
  const r = await retryFailedMessage(opts, viewer, messageId);
  return replyResponse(r);
}
