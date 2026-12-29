import { db } from "../sql.ts";
import type { WhatChimpOpts } from "../whatchimp/client.ts";
import type { WatiOpts } from "./client.ts";

// Pictures, voice messages and other files of WhatsApp messages. The CRM keeps
// only "[image]" / "[audio]" as a message's text (lib/wati/webhook.ts bodyOf);
// the file itself stays at WATI and is fetched when staff open it:
//   GET {host}/api/ext/v3/conversations/messages/file/{WATI message id}
// (tested 27 Dec 2026 on two real messages: 200, image/jpeg and audio/ogg).
// It wants WATI's own message id, not the WhatsApp id the CRM saves as a
// message's external id. The trimmed copy of each webhook event keeps both
// (`id` and `whatsappMessageId`), so the WATI id is found there; messages the
// history import brought in already carry WATI's id as their external id.
//
// The WATI token stays on the server. Nothing here is a public link: the
// route checks the viewer sees the chat, and only a saved message's own file
// is ever fetched.

export type MediaKind = "image" | "audio" | "video" | "document" | "sticker";

const KINDS: Record<string, MediaKind> = {
  image: "image",
  audio: "audio",
  voice: "audio",
  ptt: "audio",
  video: "video",
  document: "document",
  sticker: "image",
};

// The kind of file a message holds, from the text the CRM saved for it.
export function mediaKindOf(body: string | null): MediaKind | null {
  const m = body?.match(/^\[(image|audio|voice|ptt|video|document|sticker)\]/);
  return m ? KINDS[m[1]] : null;
}

// What may be shown inside the page. Anything else (a document, an SVG, HTML)
// is only ever sent as a download, never opened in the page.
const INLINE_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "audio/ogg",
  "audio/mpeg",
  "audio/mp4",
  "audio/aac",
  "audio/amr",
  "audio/x-m4a",
  "video/mp4",
  "video/3gpp",
]);
export const MAX_MEDIA_BYTES = 25 * 1024 * 1024;

// The event types WATI sends for one message (lib/wati/webhook.ts eventKey).
const EVENT_TYPES = [
  "message",
  "sessionMessageSent",
  "sessionMessageSent_v2",
  "templateMessageSent",
  "templateMessageSent_v2",
];

// WATI's own id for a message, or null when none is known.
export async function watiMessageId(
  externalId: string | null,
): Promise<string | null> {
  if (!externalId || externalId.startsWith("app:")) return null;
  const keys = EVENT_TYPES.map((t) => `${t}:${externalId}`);
  const rows = await db()`
    SELECT payload->>'id' AS id FROM integration_event
    WHERE source = 'wati' AND external_event_id = ANY(${keys}::text[])
      AND payload->>'id' IS NOT NULL
    LIMIT 1`;
  // An import-saved message already has WATI's id as its external id.
  return (rows[0]?.id as string | undefined) ?? externalId;
}

export type MediaResult =
  | {
      kind: "file";
      body: ArrayBuffer;
      type: string;
      inline: boolean;
    }
  | { kind: "gone" }
  | { kind: "too_big" }
  | { kind: "unavailable" };

export async function fetchWatiMedia(
  o: WatiOpts,
  id: string,
): Promise<MediaResult> {
  let origin: string;
  try {
    origin = new URL(o.host).origin;
  } catch {
    return { kind: "unavailable" };
  }
  return fetchFile(
    `${origin}/api/ext/v3/conversations/messages/file/${encodeURIComponent(id)}`,
    o.token,
    o.fetchImpl,
  );
}

// WhatChimp's id for a message's file, from its saved event (index: 053).
export async function whatChimpMediaId(
  externalId: string | null,
): Promise<string | null> {
  if (!externalId) return null;
  const [row] = await db()`
    SELECT payload->>'mediaId' AS id FROM integration_event
    WHERE source = 'whatchimp' AND payload->>'whatsappMessageId' = ${externalId}
      AND payload->>'mediaId' IS NOT NULL
    LIMIT 1`;
  const id = row?.id as string | undefined;
  return id && /^med_[0-9A-Za-z]+$/.test(id) ? id : null;
}

// GET /v1/media/{id}: needs an API key with Chats and notes (Read).
export const fetchWhatChimpMedia = (o: WhatChimpOpts, id: string) =>
  fetchFile(`https://api.whatchimp.com/v1/media/${id}`, o.key, o.fetchImpl);

async function fetchFile(
  url: string,
  token: string,
  fetchImpl: typeof fetch = fetch,
): Promise<MediaResult> {
  let res: Response;
  try {
    res = await fetchImpl(url, {
      headers: { Authorization: `Bearer ${token.replace(/^Bearer\s+/i, "")}` },
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    return { kind: "unavailable" };
  }
  // 400/404/410: the file is no longer there (or never was, for this id).
  if ([400, 404, 410].includes(res.status)) return { kind: "gone" };
  if (!res.ok) return { kind: "unavailable" };
  const declared = Number(res.headers.get("content-length") ?? 0);
  if (declared > MAX_MEDIA_BYTES) return { kind: "too_big" };
  const body = await res.arrayBuffer();
  if (body.byteLength > MAX_MEDIA_BYTES) return { kind: "too_big" };
  if (body.byteLength === 0) return { kind: "gone" };
  const type =
    res.headers.get("content-type")?.split(";")[0].trim().toLowerCase() ?? "";
  return {
    kind: "file",
    body,
    type: INLINE_TYPES.has(type) ? type : "application/octet-stream",
    inline: INLINE_TYPES.has(type),
  };
}
