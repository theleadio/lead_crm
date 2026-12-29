import { createHmac, timingSafeEqual } from "node:crypto";
import { appOf } from "../whatsapp/numbers.ts";
import type { WatiEvent } from "../wati/webhook.ts";
import { OUR_ID } from "./client.ts";

// WhatChimp's webhook events (api.whatchimp.com/v1/openapi.json, read 29 Dec
// 2026), turned into the shape lib/wati/webhook.ts already saves, so people,
// chats, statuses and retries work the same for both services.

const TOLERANCE_SECONDS = 300;

// webhook-signature is one or more "v1,<base64>" (two for a day after the
// secret changes): HMAC-SHA256 of "<webhook-id>.<webhook-timestamp>.<body>",
// keyed with the base64 part of the secret after "whsec_".
export function verifySignature(
  h: { id: string | null; timestamp: string | null; signature: string | null },
  rawBody: string,
  secret: string,
  now: Date = new Date(),
): boolean {
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  if (!key.length || !h.id || !h.signature || !/^\d+$/.test(h.timestamp ?? ""))
    return false;
  const age = Math.abs(now.getTime() / 1000 - Number(h.timestamp));
  if (age > TOLERANCE_SECONDS) return false;
  const want = createHmac("sha256", key)
    .update(`${h.id}.${h.timestamp}.${rawBody}`)
    .digest();
  return h.signature.split(" ").some((s) => {
    if (!s.startsWith("v1,")) return false;
    const got = Buffer.from(s.slice(3), "base64");
    return got.length === want.length && timingSafeEqual(got, want);
  });
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {};
const digits = (v: unknown) => String(v ?? "").replace(/\D/g, "");

const EVENTS: Record<string, string> = {
  "message.incoming": "message",
  "message.outgoing": "sessionMessageSent",
  "message.delivered": "sentMessageDELIVERED",
  "message.read": "sentMessageREAD",
  "message.failed": "sessionMessageFailed",
  // Ours, not WATI's: WhatChimp asks apps to forget a deleted message too.
  "message.deleted": "messageDeleted",
  "message.edited": "messageEdited",
};
// Not messages to read or answer.
const SKIPPED_TYPES = new Set(["reaction", "system", "deleted"]);
// Shown as "[image] caption"; everything else with words is plain text.
// "unsupported" may be a stand-in: the real message can follow under the same
// id, and saveMessage puts its text in place of "[unsupported] …".
const KEPT_TYPES = new Set([
  "image",
  "video",
  "audio",
  "document",
  "sticker",
  "unsupported",
]);

// Null for an event the CRM does not use: another event or channel, or a
// number that is not on WhatChimp.
export function toWatiEvent(e: Obj): WatiEvent | null {
  const eventType = EVENTS[String(e.type)];
  const channel = obj(e.channel);
  const ours = digits(channel.phone);
  if (!eventType || channel.type !== "whatsapp" || appOf(ours) !== "whatchimp")
    return null;
  const m = obj(obj(e.data).message);
  const type = String(m.type);
  if (SKIPPED_TYPES.has(type) && eventType !== "messageDeleted") return null;
  const by = obj(m.sent_by);
  const contact = obj(e.contact);
  const waId = digits(contact.phone);
  const place = obj(m.location);
  const text =
    m.text ??
    ([place.name, place.address].filter(Boolean).join(", ") ||
      (place.latitude != null
        ? `${place.latitude}, ${place.longitude}`
        : null));
  return {
    eventType,
    businessPhone: ours,
    id: m.id,
    whatsappMessageId: m.provider_message_id,
    localMessageId: obj(m.metadata)[OUR_ID],
    waId,
    // With no name WhatChimp gives the number: then the person has none yet.
    senderName: digits(contact.name) === waId ? null : contact.name,
    text,
    type: KEPT_TYPES.has(type) || !m.text ? type : "text",
    templateName: text ? null : obj(m.template).name,
    created: m.sent_at ?? m.created_at,
    // A person typed it, in WhatChimp or on the phone; anything else (n8n's
    // API key, a bot, a broadcast) has no name and shows as "Bot".
    operatorName:
      by.type === "person"
        ? (by.name ?? "WhatChimp user")
        : by.type === "business_app"
          ? "WhatsApp Business app"
          : null,
    mediaId: obj(m.media).id,
    // To find the chat in WhatChimp when it can't be saved here.
    contactId: contact.id,
    conversationId: obj(e.conversation).id,
    failedCode: obj(m.error).code,
    failedDetail: obj(m.error).message,
  };
}
