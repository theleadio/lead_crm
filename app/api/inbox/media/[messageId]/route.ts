import type { NextRequest } from "next/server";
import { apiError, forbidden } from "@/lib/api/errors";
import { getCurrentUser } from "@/lib/auth/current-user";
import { mayUseInbox, visibleMessage } from "@/lib/inbox/service";
import { watiFromEnv } from "@/lib/wati/client";
import {
  fetchWatiMedia,
  fetchWhatChimpMedia,
  mediaKindOf,
  type MediaResult,
  watiMessageId,
  whatChimpMediaId,
} from "@/lib/wati/media";
import { whatChimpFromEnv } from "@/lib/whatchimp/client";
import { appOf } from "@/lib/whatsapp/numbers";

// GET /api/inbox/media/:messageId — the picture, voice message or file of one
// WhatsApp message, for signed-in staff who may see that chat. The file comes
// from WATI (or WhatChimp, for a chat on its number) through the CRM: the
// access never reaches the browser, and
// only a saved message's own file is ever fetched. ?download=1 forces a
// download (Safari can't play every voice format).
// A message this young may not have its file ready yet.
const RECENT_MS = 15 * 60 * 1000;

export async function GET(
  request: NextRequest,
  ctx: RouteContext<"/api/inbox/media/[messageId]">,
) {
  const viewer = await getCurrentUser();
  if (!viewer) return apiError(401, "unauthenticated", "Sign in to continue.");
  if (!(await mayUseInbox(viewer)))
    return forbidden(viewer, request, { what: "the inbox", resource: "inbox" });

  const { messageId } = await ctx.params;
  const message = await visibleMessage(viewer, messageId);
  if (!message || !mediaKindOf(message.body))
    return apiError(404, "not_found", "That file isn't available.");
  let file: MediaResult;
  if (appOf(message.businessPhone) === "whatchimp") {
    const whatchimp = whatChimpFromEnv();
    if (!whatchimp)
      return apiError(503, "unavailable", "WhatsApp isn't connected here.");
    const id = await whatChimpMediaId(message.externalId);
    file = id ? await fetchWhatChimpMedia(whatchimp, id) : { kind: "gone" };
  } else {
    const wati = watiFromEnv();
    if (!wati)
      return apiError(503, "unavailable", "WhatsApp isn't connected here.");
    const watiId = await watiMessageId(message.externalId);
    if (!watiId)
      return apiError(404, "not_found", "That file isn't available.");
    file = await fetchWatiMedia(wati, watiId);
  }
  if (file.kind === "gone") {
    // A file that has only just arrived may not be at WATI (or its event not
    // saved here) yet: say "try again" instead of "gone".
    if (Date.now() - message.sentAt.getTime() < RECENT_MS)
      return apiError(
        503,
        "not_ready",
        "This file is still arriving. Try again in a moment.",
      );
    return apiError(404, "not_found", "WhatsApp no longer has this file.");
  }
  if (file.kind === "too_big")
    return apiError(413, "too_big", "This file is too large to open here.");
  if (file.kind === "unavailable")
    return apiError(502, "unavailable", "Couldn't get the file. Try again.");

  const download =
    !file.inline || request.nextUrl.searchParams.get("download") === "1";
  return new Response(file.body, {
    headers: {
      "Content-Type": file.type,
      "Content-Length": String(file.body.byteLength),
      // Never run as a page. Private: only this browser may keep it, an hour (a
      // message's file never changes), so scrolling back doesn't ask WATI again.
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "sandbox; default-src 'none'",
      "Cache-Control": "private, max-age=3600",
      "Content-Disposition": download
        ? 'attachment; filename="file"'
        : "inline",
    },
  });
}
