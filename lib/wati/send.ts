import { announceInboxChange } from "../realtime/inbox.ts";
import type { Viewer } from "../auth/permissions.ts";
import {
  canResend,
  conversationDetail,
  replyWindow,
} from "../inbox/service.ts";
import { db } from "../sql.ts";
import { sendWhatChimpText, type WhatChimpOpts } from "../whatchimp/client.ts";
import { APP_NAME, appOf } from "../whatsapp/numbers.ts";
import {
  failureDetail,
  sendTemplate,
  sendText,
  WatiBusy,
  WatiRefused,
  type WatiOpts,
} from "./client.ts";
import { markReplied } from "./webhook.ts";
import { approvedTemplates, checkTemplate, fillTemplate } from "./templates.ts";

export { watiFromEnv, type WatiOpts } from "./client.ts";

// Replying on WhatsApp from the inbox, through WATI API v3 (docs.wati.io):
// free text inside the 24-hour window, or an approved template at any time. Host only, Bearer token. Errors
// carry the status only: a body can echo the phone number. Moved from
// lead_sales (its PR #21) with the inbox, migration 019. Template sends for
// automations stay in lead_sales, which runs them.
//
// The reply is saved first as `out`, with an id of our own ("app:<uuid>").
// WATI's echo of it (lib/wati/webhook.ts) is matched by thread, text and
// time, and the row takes WATI's id, so delivery and read events find it.
// A template's id goes to WATI as local_message_id; an event that finds the
// row by it stores WATI's id beside ours (provider_message_id, migration
// 022). A 429 / 408 is "busy": not sent, send again in a minute.
//
// A chat on our second number goes out through WhatChimp instead
// (conversation.business_phone, lib/whatsapp/numbers.ts). Text only so far;
// templates go through WATI, so only to chats on its number.

// What is connected: either may be missing.
export type SendOpts = {
  wati?: WatiOpts;
  whatchimp?: WhatChimpOpts;
};

export type ReplyResult =
  | { kind: "sent" }
  | { kind: "not_found" }
  | { kind: "invalid"; message: string }
  | { kind: "send_failed"; detail?: string }
  // WATI is rate-limiting: not sent, send again in a minute.
  | { kind: "busy" }
  // Template only: WATI gave no clear answer, so it may have gone out.
  | { kind: "unknown" };

export async function sendInboxReply(
  ...args: Parameters<typeof sendInboxReplyInner>
): Promise<ReplyResult> {
  try {
    return await sendInboxReplyInner(...args);
  } finally {
    // Open Inbox pages load the change (lib/realtime/inbox.ts).
    await announceInboxChange();
  }
}

type Chat = { external_thread_id: string; business_phone: string };

// How this chat's texts are sent, or why they can't be.
function textSender(
  o: SendOpts,
  c: Chat,
): ((text: string, ourId: string) => Promise<void>) | string {
  const app = appOf(c.business_phone);
  const { wati, whatchimp } = o;
  if (app === "wati" && wati)
    return (text) => sendText(wati, c.external_thread_id, text);
  if (app === "whatchimp" && whatchimp)
    return (text, ourId) =>
      sendWhatChimpText(whatchimp, {
        from: c.business_phone,
        to: c.external_thread_id,
        text,
        ourId,
      });
  return `Sending from this WhatsApp number isn't set up${app ? ` (${APP_NAME[app]})` : ""}.`;
}

// A reply typed in the inbox. Only inside the free-reply window. The first
// one stops the reply deadline of the conversation's open enquiries.
async function sendInboxReplyInner(
  o: SendOpts,
  viewer: Viewer,
  conversationId: string,
  text: string,
): Promise<ReplyResult> {
  const body = text.trim();
  if (!body || body.length > 4000)
    return { kind: "invalid", message: "Write 1 to 4,000 characters." };
  // Only a conversation this user may open (an unseen one is audited there).
  if (!(await conversationDetail(viewer, conversationId)))
    return { kind: "not_found" };
  const [c] = await db()`
    SELECT person_id, channel, external_thread_id, business_phone,
           last_inbound_at
    FROM conversation WHERE id = ${conversationId}`;
  if (!c || c.channel !== "whatsapp") return { kind: "not_found" };
  if (replyWindow("whatsapp", c.last_inbound_at) !== "open")
    return {
      kind: "invalid",
      message:
        "The free-reply window has closed: WhatsApp needs an approved template to reply.",
    };
  const send = textSender(o, c as unknown as Chat);
  if (typeof send === "string") return { kind: "invalid", message: send };
  const ext = `app:${crypto.randomUUID()}`;
  await db()`
    INSERT INTO conversation_message (conversation_id, person_id, channel,
      direction, external_message_id, body, status, sent_by_user_id)
    VALUES (${conversationId}, ${c.person_id}, 'whatsapp', 'out', ${ext},
            ${body}, 'queued', ${viewer.id})`;
  await db()`
    UPDATE conversation SET last_message_at = now() WHERE id = ${conversationId}`;
  try {
    await send(body, ext);
  } catch (e) {
    // No clear answer (timeout, 5xx): it may have gone out, so the row stays
    // queued and nobody is offered a blind resend.
    if (!(e instanceof WatiRefused)) {
      console.error(`whatsapp send unclear: ${failureDetail(e)}`);
      return { kind: "unknown" };
    }
    await db()`
      UPDATE conversation_message SET status = 'failed'
      WHERE channel = 'whatsapp' AND external_message_id = ${ext}`;
    if (e instanceof WatiBusy) return { kind: "busy" };
    const detail = failureDetail(e);
    console.error(`whatsapp send failed: ${detail}`);
    return { kind: "send_failed", detail };
  }
  // Only if still queued: an echo that arrived first may have taken WATI's
  // id and status already.
  await db()`
    UPDATE conversation_message SET status = 'sent'
    WHERE channel = 'whatsapp' AND external_message_id = ${ext}
      AND status = 'queued'`;
  await markReplied(conversationId);
  return { kind: "sent" };
}

export async function retryFailedMessage(
  ...args: Parameters<typeof retryFailedMessageInner>
): Promise<ReplyResult> {
  try {
    return await retryFailedMessageInner(...args);
  } finally {
    // Open Inbox pages load the change (lib/realtime/inbox.ts).
    await announceInboxChange();
  }
}

// "Try again" on a message WATI refused (status failed). Only the one press
// that moves it failed -> queued sends, so a double press sends once. Free
// text only inside the 24-hour window; after that staff send a template.
async function retryFailedMessageInner(
  o: SendOpts,
  viewer: Viewer,
  messageId: string,
): Promise<ReplyResult> {
  const [m] = await db()`
    SELECT id, conversation_id, body, external_message_id
    FROM conversation_message
    WHERE id = ${messageId} AND channel = 'whatsapp' AND direction = 'out'`;
  if (!m) return { kind: "not_found" };
  if (!(await conversationDetail(viewer, m.conversation_id)))
    return { kind: "not_found" };
  const [c] = await db()`
    SELECT external_thread_id, business_phone, last_inbound_at
    FROM conversation WHERE id = ${m.conversation_id}`;
  if (!c) return { kind: "not_found" };
  if (replyWindow("whatsapp", c.last_inbound_at) !== "open")
    return {
      kind: "invalid",
      message:
        "The 24-hour window has closed, so WhatsApp only takes an approved template now. Use Send template.",
    };
  const businessPhone = c.business_phone as string;
  if (
    !canResend({
      body: m.body,
      externalId: m.external_message_id,
      businessPhone,
    })
  )
    return {
      kind: "invalid",
      message:
        "Only a text message can be sent again from here. Send this one again from the app it was sent in.",
    };
  const send = textSender(o, c as unknown as Chat);
  if (typeof send === "string") return { kind: "invalid", message: send };
  // On WhatChimp each try has its own id, so a late event about the last try
  // can't change this one's status.
  const ourId =
    appOf(businessPhone) === "whatchimp"
      ? `app:${crypto.randomUUID()}`
      : (m.external_message_id as string | null);
  const [claimed] = await db()`
    UPDATE conversation_message
    SET status = 'queued', external_message_id = ${ourId},
        provider_message_id = CASE WHEN external_message_id = ${ourId}
          THEN provider_message_id END
    WHERE id = ${messageId} AND status = 'failed' RETURNING id`;
  if (!claimed)
    return {
      kind: "invalid",
      message: "This message is already being sent again, or was not failed.",
    };
  try {
    await send(String(m.body), String(ourId));
  } catch (e) {
    if (!(e instanceof WatiRefused)) return { kind: "unknown" };
    await db()`
      UPDATE conversation_message SET status = 'failed' WHERE id = ${messageId}`;
    return e instanceof WatiBusy
      ? { kind: "busy" }
      : { kind: "send_failed", detail: failureDetail(e) };
  }
  await db()`
    UPDATE conversation_message SET status = 'sent'
    WHERE id = ${messageId} AND status = 'queued'`;
  await markReplied(m.conversation_id);
  return { kind: "sent" };
}

export const TEMPLATE_NAME = /^[a-z0-9_]{1,100}$/;

// An approved WATI template typed in the inbox: what staff send once the
// free-reply window has closed. Saved first as `queued` under our own id,
// which goes to WATI as local_message_id. WATI refusing it (a wrong name, an
// unapproved template, a bad number) marks it failed; no clear answer
// (timeout, 5xx) keeps it queued and says so, so staff check WATI before
// sending again rather than send it twice. A sent one is staff answering:
// it stops the reply deadline, as a typed reply does.
export async function sendInboxTemplate(
  o: WatiOpts,
  viewer: Viewer,
  conversationId: string,
  template: string,
  params: { name: string; value: string }[],
): Promise<ReplyResult> {
  const name = template.trim();
  if (!TEMPLATE_NAME.test(name))
    return {
      kind: "invalid",
      message:
        "Type the template's name as it is in WATI: lowercase letters, digits and _.",
    };
  if (!(await conversationDetail(viewer, conversationId)))
    return { kind: "not_found" };
  if (!(await onWati(conversationId))) return NOT_ON_WATI;
  // Only a template WATI lists as approved, with every variable filled.
  let list;
  try {
    list = await approvedTemplates(o);
  } catch {
    return {
      kind: "invalid",
      message: "Couldn't load WATI's templates. Try again in a minute.",
    };
  }
  const check = checkTemplate(list, name, params);
  if (check.kind === "unknown_template")
    return {
      kind: "invalid",
      message:
        "That isn't an approved template in WATI. Pick one from the list.",
    };
  if (check.kind === "missing")
    return {
      kind: "invalid",
      message: `Fill in: ${check.names.join(", ")}.`,
    };
  const t = check.template;
  const wording = fillTemplate(
    t.body,
    Object.fromEntries(check.params.map((p) => [p.name, p.value])),
  );
  return deliverTemplate(
    o,
    viewer,
    conversationId,
    name,
    check.params,
    wording,
  );
}

const NOT_ON_WATI: ReplyResult = {
  kind: "invalid",
  message:
    "Templates can't be sent from this WhatsApp number here yet. Send it in WhatChimp.",
};

async function onWati(conversationId: string): Promise<boolean> {
  const [c] = await db()`
    SELECT business_phone FROM conversation WHERE id = ${conversationId}`;
  return !c || appOf(c.business_phone as string) === "wati";
}

export async function deliverTemplate(
  ...args: Parameters<typeof deliverTemplateInner>
): Promise<ReplyResult> {
  try {
    return await deliverTemplateInner(...args);
  } finally {
    // Open Inbox pages load the change (lib/realtime/inbox.ts).
    await announceInboxChange();
  }
}

// The sending itself, for callers that checked access their own way: the
// inbox above, and the HRDC deal's reminder.
async function deliverTemplateInner(
  o: WatiOpts,
  viewer: Viewer,
  conversationId: string,
  name: string,
  params: { name: string; value: string }[],
  // The filled-in wording, saved as the message so WATI's echo of it adopts
  // this row and one send shows once. Without it the row says "[template x]".
  wording?: string,
): Promise<ReplyResult> {
  const [c] = await db()`
    SELECT person_id, channel, external_thread_id
    FROM conversation WHERE id = ${conversationId}`;
  if (!c || c.channel !== "whatsapp") return { kind: "not_found" };
  if (!(await onWati(conversationId))) return NOT_ON_WATI;
  const ext = `app:${crypto.randomUUID()}`;
  await db()`
    INSERT INTO conversation_message (conversation_id, person_id, channel,
      direction, external_message_id, body, status, sent_by_user_id)
    VALUES (${conversationId}, ${c.person_id}, 'whatsapp', 'out', ${ext},
            ${wording?.trim() || `[template ${name}]`}, 'queued', ${viewer.id})`;
  await db()`
    UPDATE conversation
    SET last_message_at = greatest(last_message_at, clock_timestamp())
    WHERE id = ${conversationId}`;
  try {
    await sendTemplate(o, c.external_thread_id, name, ext, params);
  } catch (e) {
    if (e instanceof WatiRefused) {
      await db()`
        UPDATE conversation_message SET status = 'failed'
        WHERE channel = 'whatsapp' AND external_message_id = ${ext}`;
      return e instanceof WatiBusy
        ? { kind: "busy" }
        : { kind: "send_failed", detail: failureDetail(e) };
    }
    return { kind: "unknown" };
  }
  await db()`
    UPDATE conversation_message SET status = 'sent'
    WHERE channel = 'whatsapp' AND external_message_id = ${ext}
      AND status = 'queued'`;
  await markReplied(conversationId);
  return { kind: "sent" };
}
