import type { ReplyResult } from "../wati/send.ts";
import { apiError } from "./errors";

// The answer to a reply, or a "Try again", from the inbox (lib/wati/send.ts).
export function replyResponse(r: ReplyResult): Response {
  switch (r.kind) {
    case "sent":
      return new Response(null, { status: 204 });
    case "not_found":
      return apiError(
        404,
        "not_found",
        "This WhatsApp conversation doesn't exist, or isn't one you can see.",
      );
    case "invalid":
      return apiError(422, "invalid", r.message);
    case "busy":
      return apiError(
        429,
        "busy",
        "WhatsApp sending is busy right now, so it wasn't sent. Wait a minute and send it again.",
      );
    case "unknown":
      return apiError(
        502,
        "unknown",
        "No clear answer came back, so the message may have gone out. Check the chat in WATI (8388) or WhatChimp (6054) before sending it again.",
      );
    case "send_failed":
      return apiError(
        502,
        "send_failed",
        `WhatsApp did not accept the message (${r.detail ?? "no detail"}). ${sendHint(r.detail)}`,
      );
  }
}

// What to check, from the status WATI or WhatChimp gave.
function sendHint(detail?: string): string {
  if (detail?.startsWith("WhatChimp")) {
    if (detail.includes("(401)"))
      return "WhatChimp rejected the key: check WHATCHIMP_API_KEY.";
    if (detail.includes("(403)"))
      return "The WhatChimp key may not be allowed to send from this number.";
    return "Try again, or check the number in WhatChimp.";
  }
  if (detail?.includes("(401)"))
    return "WATI rejected the token: check WATI_API_TOKEN.";
  if (detail?.includes("(403)"))
    return "The WATI token may lack permission to send (needs the api or conversationsv3:write scope).";
  if (detail?.includes("(404)")) return "Check WATI_API_HOST.";
  if (detail?.includes("not a valid address")) return "Check WATI_API_HOST.";
  return "Try again, or check the WATI connection.";
}
