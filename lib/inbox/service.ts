import { writeAudit } from "../audit.ts";
import type { Role, Viewer } from "../auth/permissions.ts";
import { enquiryAccessSql } from "../enquiries/access.ts";
import { createEnquiry, type CreateResult } from "../enquiries/create.ts";
import { suggestCategory } from "../enquiries/routing.ts";
import { isUuid } from "../people/service.ts";
import { db, withTransaction } from "../sql.ts";
import { type MediaKind, mediaKindOf } from "../wati/media.ts";
import { appOf, MAIN_NUMBER } from "../whatsapp/numbers.ts";
import { previewOf } from "./preview.ts";
import { announceInboxChange } from "../realtime/inbox.ts";

// The inbox (migration 019, from the lead_sales ticket design §4–§6): one list
// of customer conversations from every channel. Today the website help form
// feeds it; WhatsApp (WATI), Messenger, Instagram and email join the same
// tables (`conversation`, `conversation_message`) as each is connected.
//
// Who sees conversations (decided 4 Nov; operations and finance added 28 Dec
// 2026): support, sales, operations, finance, super_admin and management see
// and answer all of them; anyone else sees only conversations with an
// enquiry of one of their teams.

export const CONVERSATION_CHANNELS = [
  "whatsapp",
  "email",
  "messenger",
  "instagram",
  "web_form",
] as const;
export type ConversationChannel = (typeof CONVERSATION_CHANNELS)[number];
export const CONVERSATION_STATUSES = ["open", "snoozed", "closed"] as const;
export type ConversationStatus = (typeof CONVERSATION_STATUSES)[number];

const SEE_ALL: readonly Role[] = [
  "super_admin",
  "management",
  "support",
  "sales",
  "operations",
  "finance",
];
export const seesWholeInbox = (role: Role) => SEE_ALL.includes(role);

// WhatsApp and Messenger allow free-form replies only for a while after the
// customer's last message. 24 hours is the window as understood when this was
// written; check it against Meta's current documentation before replies are
// built.
export const REPLY_WINDOW_HOURS = 24;
const WINDOWED: readonly ConversationChannel[] = [
  "whatsapp",
  "messenger",
  "instagram",
];

export function replyWindow(
  channel: ConversationChannel,
  lastInboundAt: Date | null,
  now: Date = new Date(),
): "open" | "closed" | "not_applicable" {
  if (!WINDOWED.includes(channel)) return "not_applicable";
  if (!lastInboundAt) return "closed";
  return now.getTime() - lastInboundAt.getTime() < REPLY_WINDOW_HOURS * 3600_000
    ? "open"
    : "closed";
}

// "This viewer may see conversation c".
function visible(viewer: Viewer) {
  const sql = db();
  if (seesWholeInbox(viewer.role)) return sql`true`;
  return sql`EXISTS (
    SELECT 1 FROM enquiry e
    JOIN team_member m ON m.team_id = e.team_id AND m.user_id = ${viewer.id}
    WHERE e.conversation_id = c.id)`;
}

// One WhatsApp message's saved text and id, when the viewer may see its chat.
export async function visibleMessage(
  viewer: Viewer,
  messageId: string,
): Promise<{
  body: string | null;
  externalId: string | null;
  businessPhone: string;
  sentAt: Date;
} | null> {
  if (!isUuid(messageId)) return null;
  const [m] = await db()`
    SELECT m.body, m.external_message_id, m.sent_at, c.business_phone
    FROM conversation_message m
    JOIN conversation c ON c.id = m.conversation_id
    WHERE m.id = ${messageId} AND m.channel = 'whatsapp' AND ${visible(viewer)}`;
  return m
    ? {
        body: m.body as string | null,
        externalId: m.external_message_id as string | null,
        businessPhone: m.business_phone as string,
        sentAt: m.sent_at as Date,
      }
    : null;
}

// Whether "Try again" can send a failed message as it was. It sends plain
// text, so never a file, a template or anything else the CRM holds only as
// "[kind] …". On WhatChimp only a reply typed here: a bot's message may have
// had buttons, which are not in the saved text.
const NOT_PLAIN =
  /^\[(image|audio|voice|ptt|video|document|sticker|location|contacts|interactive|order|reply|form_reply|unsupported|message|template( [^\]]*)?)\]/;

export const canResend = (m: {
  body: string | null;
  externalId: string | null;
  businessPhone: string;
}): boolean =>
  Boolean(m.body) &&
  !NOT_PLAIN.test(m.body!) &&
  (appOf(m.businessPhone) !== "whatchimp" ||
    Boolean(m.externalId?.startsWith("app:")));

// Whether the inbox link shows: everyone who sees it whole, and any team
// member (who may have conversations through their team's enquiries).
export async function mayUseInbox(viewer: Viewer): Promise<boolean> {
  if (seesWholeInbox(viewer.role)) return true;
  const [m] = await db()`
    SELECT 1 FROM team_member WHERE user_id = ${viewer.id} LIMIT 1`;
  return Boolean(m);
}

// §9.2 "WhatsApp via WATI" (agreed with Shawn, 17 Nov 2026): the person page
// opens their WhatsApp thread in the inbox, which sends replies and templates.
// Someone who never messaged us has no thread yet; the roles that see the
// whole inbox may start one (openPersonWhatsapp). Null hides the button: no
// thread the viewer may open and nothing they may start. The main number's
// chat only; one on our second number opens from the Inbox.
export async function personWhatsapp(
  viewer: Viewer,
  personId: string,
): Promise<{ threadId: string | null } | null> {
  if (!isUuid(personId)) return null;
  const [c] = await db()`
    SELECT c.id FROM conversation c
    WHERE c.person_id = ${personId} AND c.channel = 'whatsapp'
      AND c.business_phone = ${MAIN_NUMBER} AND ${visible(viewer)}
    ORDER BY c.last_message_at DESC NULLS LAST, c.created_at DESC
    LIMIT 1`;
  if (c) return { threadId: c.id as string };
  if (!seesWholeInbox(viewer.role)) return null;
  // phone_e164 is empty for a possible duplicate phone (§12.2): no button.
  const [p] = await db()`
    SELECT 1 FROM person
    WHERE id = ${personId} AND phone_e164 IS NOT NULL
      AND deleted_at IS NULL AND merged_into_id IS NULL`;
  return p ? { threadId: null } : null;
}

export type OpenWhatsappResult =
  | { kind: "ok"; conversationId: string }
  | { kind: "forbidden" }
  | { kind: "not_found" }
  | { kind: "no_phone" }
  // The number's thread belongs to another person record: a likely duplicate.
  | { kind: "number_taken"; otherPersonId: string };

// POST /api/people/:id/whatsapp. Their existing thread, or a new empty one
// keyed like the WATI webhook and history import (phone_e164 without "+"), so
// their first reply lands in it. A row already on that key is never taken
// over (Shawn, 17 Nov). The first message is a template from the inbox.
export async function openPersonWhatsapp(
  viewer: Viewer,
  personId: string,
): Promise<OpenWhatsappResult> {
  if (!isUuid(personId)) return { kind: "not_found" };
  const now = await personWhatsapp(viewer, personId);
  if (now?.threadId) return { kind: "ok", conversationId: now.threadId };
  if (!seesWholeInbox(viewer.role)) return { kind: "forbidden" };
  return startThread(viewer, personId, "person_page");
}

type ThreadResult = Exclude<OpenWhatsappResult, { kind: "forbidden" }>;

// The person's newest thread, or a new one, without the inbox's own access
// rule: for a message sent from another record (an HRDC deal), whose caller
// has checked who may send it.
export async function personThread(
  viewer: Viewer,
  personId: string,
): Promise<ThreadResult> {
  const [c] = await db()`
    SELECT id FROM conversation
    WHERE person_id = ${personId} AND channel = 'whatsapp'
      AND business_phone = ${MAIN_NUMBER}
    ORDER BY last_message_at DESC NULLS LAST, created_at DESC LIMIT 1`;
  return c
    ? { kind: "ok", conversationId: c.id as string }
    : startThread(viewer, personId, "hrdc_deal");
}

function startThread(
  viewer: Viewer,
  personId: string,
  startedBy: string,
): Promise<ThreadResult> {
  return withTransaction(async (): Promise<ThreadResult> => {
    const sql = db();
    const [p] = await sql`
      SELECT phone_e164 FROM person
      WHERE id = ${personId} AND deleted_at IS NULL AND merged_into_id IS NULL`;
    if (!p) return { kind: "not_found" };
    if (!p.phone_e164) return { kind: "no_phone" };
    const thread = (p.phone_e164 as string).replace(/^\+/, "");
    const made = await sql`
      INSERT INTO conversation (person_id, channel, external_thread_id,
                                business_phone)
      VALUES (${personId}, 'whatsapp', ${thread}, ${MAIN_NUMBER})
      ON CONFLICT (channel, external_thread_id, business_phone) DO NOTHING
      RETURNING id`;
    const [c] = await sql`
      SELECT id, person_id FROM conversation
      WHERE channel = 'whatsapp' AND external_thread_id = ${thread}
        AND business_phone = ${MAIN_NUMBER}`;
    if (c.person_id !== personId)
      return { kind: "number_taken", otherPersonId: c.person_id as string };
    if (made.length)
      await writeAudit({
        userId: viewer.id,
        action: "create",
        entity: "conversation",
        entityId: c.id as string,
        before: null,
        after: {
          channel: "whatsapp",
          person_id: personId,
          started_by: startedBy,
        },
      });
    return { kind: "ok", conversationId: c.id as string };
  });
}

// ---- List ---------------------------------------------------------------------

export type InboxFilter = {
  channel?: ConversationChannel | "all";
  // One of our WhatsApp numbers: only its chats.
  businessPhone?: string | null;
  who?: "mine" | "unassigned" | "all";
  status?: ConversationStatus | "all";
  needsReply?: boolean;
  limit?: number;
};

export type InboxItem = {
  id: string;
  channel: ConversationChannel;
  // Which of our WhatsApp numbers the chat is on (WhatsApp only).
  businessPhone: string;
  status: ConversationStatus;
  personName: string;
  assigneeName: string | null;
  lastMessageAt: Date | null;
  lastDirection: "in" | "out" | null;
  preview: string | null;
  openEnquiries: number;
};

// The list's rows: the viewer's threads that match the filter. Shared by the
// list and the "Needs reply" count, so the number matches what the list shows.
function inboxFrom(viewer: Viewer, f: InboxFilter) {
  const sql = db();
  const channel = f.channel && f.channel !== "all" ? f.channel : null;
  const status = f.status ?? "open";
  const who = f.who ?? "all";
  return sql`
    FROM conversation c
    JOIN person p ON p.id = c.person_id
    LEFT JOIN app_user u ON u.id = c.assigned_user_id
    LEFT JOIN LATERAL (
      SELECT direction, body FROM conversation_message m
      WHERE m.conversation_id = c.id
      ORDER BY m.sent_at DESC, m.created_at DESC LIMIT 1
    ) last ON true
    WHERE ${visible(viewer)}
      AND p.deleted_at IS NULL
      -- A thread started from the person page with nothing sent yet stays out
      -- of the list (17 Nov); the person page still opens it directly.
      AND last.direction IS NOT NULL
      ${channel ? sql`AND c.channel = ${channel}` : sql``}
      ${f.businessPhone ? sql`AND c.channel = 'whatsapp' AND c.business_phone = ${f.businessPhone}` : sql``}
      ${status !== "all" ? sql`AND c.status = ${status}` : sql``}
      ${who === "mine" ? sql`AND c.assigned_user_id = ${viewer.id}` : sql``}
      ${who === "unassigned" ? sql`AND c.assigned_user_id IS NULL` : sql``}
      ${f.needsReply ? sql`AND last.direction = 'in'` : sql``}`;
}

// Threads whose last message is the customer's: the "Needs reply" number on
// the inbox filter.
export async function needsReplyCount(
  viewer: Viewer,
  f: InboxFilter = {},
): Promise<number> {
  const [r] = await db()`
    SELECT count(*)::int AS n ${inboxFrom(viewer, { ...f, needsReply: true })}`;
  return r.n as number;
}

export async function listConversations(
  viewer: Viewer,
  f: InboxFilter = {},
): Promise<InboxItem[]> {
  const sql = db();
  const limit = Math.min(Math.max(f.limit ?? 100, 1), 300);
  const rows = await sql`
    SELECT c.id, c.channel, c.business_phone, c.status, c.last_message_at,
           p.full_name AS person_name, u.full_name AS assignee_name,
           last.direction AS last_direction, left(last.body, 140) AS preview,
           (SELECT count(*)::int FROM enquiry e
            WHERE e.conversation_id = c.id
              AND e.status IN ('open','waiting_customer')) AS open_enquiries
    ${inboxFrom(viewer, f)}
    ORDER BY c.last_message_at DESC NULLS LAST, c.created_at DESC
    LIMIT ${limit}`;
  return rows.map((r) => ({
    id: r.id,
    channel: r.channel,
    businessPhone: r.business_phone,
    status: r.status,
    personName: r.person_name,
    assigneeName: r.assignee_name,
    lastMessageAt: r.last_message_at,
    lastDirection: r.last_direction,
    preview: previewOf(r.preview),
    openEnquiries: r.open_enquiries,
  }));
}

// ---- One conversation ---------------------------------------------------------

export type ConversationDetail = {
  id: string;
  channel: ConversationChannel;
  businessPhone: string;
  status: ConversationStatus;
  assignedUserId: string | null;
  assigneeName: string | null;
  lastInboundAt: Date | null;
  replyWindow: ReturnType<typeof replyWindow>;
  person: {
    id: string;
    fullName: string;
    email: string | null;
    phone: string | null;
    preferredLanguage: string | null;
    needsReview: boolean;
  };
  messages: {
    id: string;
    direction: "in" | "out";
    body: string | null;
    // A picture, voice message or other file held at WATI or WhatChimp
    // (lib/wati/media.ts).
    media: MediaKind | null;
    sentAt: Date;
    status: string;
    // Still "queued" minutes after it was sent: no clear answer came back, so
    // it may have gone out (no blind resend is offered).
    maybeSent: boolean;
    // A failed message that "Try again" can send as it was.
    canResend: boolean;
    senderName: string | null;
    // Sent by the system or a WATI bot or broadcast, not a person.
    automated: boolean;
    attachments: number;
  }[];
  // Every enquiry on the conversation, so no one makes a second one. Those the
  // viewer may not open (another team's, or Finance's) show only their
  // number, team and status: no subject, no link.
  enquiries: {
    id: string;
    number: string;
    subject: string | null;
    status: string;
    teamName: string;
    canOpen: boolean;
  }[];
  suggestedCategory: string | null;
  // WhatsApp to someone who never wrote to us and has no current
  // marketing_whatsapp grant (§5 consent): the template box warns, and
  // sending stays allowed (decided 17 Nov: warn, don't block).
  consentWarning: boolean;
};

export async function conversationDetail(
  viewer: Viewer,
  id: string,
): Promise<ConversationDetail | null> {
  if (!isUuid(id)) return null;
  const sql = db();
  const [c] = await sql`
    SELECT c.*, u.full_name AS assignee_name,
           p.full_name, p.email, p.phone_e164, p.phone, p.preferred_language,
           p.needs_review,
           (SELECT is_granted FROM consent_current k
            WHERE k.person_id = c.person_id AND k.purpose = 'marketing_whatsapp')
             AS whatsapp_consent
    FROM conversation c
    JOIN person p ON p.id = c.person_id
    LEFT JOIN app_user u ON u.id = c.assigned_user_id
    WHERE c.id = ${id} AND ${visible(viewer)}`;
  if (!c) {
    const [exists] = await sql`SELECT 1 FROM conversation WHERE id = ${id}`;
    if (exists)
      await writeAudit({
        userId: viewer.id,
        action: "permission_denied",
        entity: "conversation",
        entityId: id,
        before: null,
        after: null,
      });
    return null;
  }
  const [messages, enquiries] = await Promise.all([
    // sender_name: the CRM user who sent it, else the name WhatChimp gave with
    // it, from its saved event (index: 053).
    sql`
      SELECT m.id, m.direction, m.body, m.sent_at, m.status, m.automated,
             m.external_message_id,
             cardinality(m.attachment_paths) AS attachments,
             coalesce(u.full_name, CASE WHEN m.direction = 'out' AND NOT m.automated THEN (
               SELECT e.payload->>'operatorName' FROM integration_event e
               WHERE e.source = 'whatchimp'
                 AND e.payload->>'whatsappMessageId' = m.external_message_id
                 AND e.payload->>'operatorName' IS NOT NULL
               LIMIT 1) END) AS sender_name
      FROM conversation_message m
      LEFT JOIN app_user u ON u.id = m.sent_by_user_id
      WHERE m.conversation_id = ${id}
      ORDER BY m.sent_at, m.created_at`,
    // can_open: the same condition as the queue (lib/enquiries/access.ts).
    sql`
      SELECT e.id, e.number, e.subject, e.status, t.name AS team_name,
             (${enquiryAccessSql(sql, viewer, "read")}) AS can_open
      FROM enquiry e JOIN team t ON t.id = e.team_id
      WHERE e.conversation_id = ${id}
      ORDER BY e.created_at DESC`,
  ]);
  const lastIn = [...messages].reverse().find((m) => m.direction === "in");
  return {
    id: c.id,
    channel: c.channel,
    businessPhone: c.business_phone,
    status: c.status,
    assignedUserId: c.assigned_user_id,
    assigneeName: c.assignee_name,
    lastInboundAt: c.last_inbound_at,
    replyWindow: replyWindow(c.channel, c.last_inbound_at),
    person: {
      id: c.person_id,
      fullName: c.full_name,
      email: c.email,
      phone: c.phone_e164 ?? c.phone,
      preferredLanguage: c.preferred_language,
      needsReview: c.needs_review,
    },
    messages: messages.map((m) => ({
      id: m.id,
      direction: m.direction,
      body: m.body,
      sentAt: m.sent_at,
      status: m.status,
      maybeSent:
        m.direction === "out" &&
        m.status === "queued" &&
        Date.now() - new Date(m.sent_at).getTime() > 30_000,
      canResend: canResend({
        body: m.body,
        externalId: m.external_message_id,
        businessPhone: c.business_phone,
      }),
      senderName: m.sender_name,
      automated: m.automated,
      attachments: Number(m.attachments ?? 0),
      media: c.channel === "whatsapp" ? mediaKindOf(m.body) : null,
    })),
    enquiries: enquiries.map((e) => ({
      id: e.id,
      number: e.number,
      subject: e.can_open ? e.subject : null,
      status: e.status,
      teamName: e.team_name,
      canOpen: e.can_open,
    })),
    suggestedCategory: lastIn?.body ? await suggestCategory(lastIn.body) : null,
    consentWarning:
      c.channel === "whatsapp" && !lastIn && c.whatsapp_consent !== true,
  };
}

// ---- Changes ------------------------------------------------------------------

export type InboxWriteResult =
  { kind: "ok" } | { kind: "not_found" } | { kind: "invalid"; message: string };

// The conversation, locked, if the viewer may see it; otherwise not_found (the
// same answer as a missing one), with the refusal audited.
async function withConversation(
  viewer: Viewer,
  id: string,
  fn: (c: Record<string, unknown>) => Promise<InboxWriteResult>,
): Promise<InboxWriteResult> {
  if (!isUuid(id)) return { kind: "not_found" };
  let denied = false;
  const result = await withTransaction(async (): Promise<InboxWriteResult> => {
    const sql = db();
    const [c] = await sql`
      SELECT c.* FROM conversation c WHERE c.id = ${id} FOR UPDATE`;
    if (!c) return { kind: "not_found" };
    const [ok] = await sql`
      SELECT 1 FROM conversation c WHERE c.id = ${id} AND ${visible(viewer)}`;
    if (!ok) {
      denied = true;
      return { kind: "not_found" };
    }
    return fn(c);
  });
  if (denied)
    await writeAudit({
      userId: viewer.id,
      action: "permission_denied",
      entity: "conversation",
      entityId: id,
      before: null,
      after: null,
    });
  return result;
}

// Assign to anyone who may work the whole inbox (or nobody).
export async function assignConversation(
  viewer: Viewer,
  id: string,
  userId: string | null,
): Promise<InboxWriteResult> {
  return withConversation(viewer, id, async (c) => {
    const sql = db();
    if (userId !== null) {
      if (!isUuid(userId))
        return { kind: "invalid", message: "Pick someone from the list." };
      const [u] = await sql`
        SELECT role_code FROM app_user WHERE id = ${userId} AND is_active`;
      if (!u || !seesWholeInbox(u.role_code as Role))
        return {
          kind: "invalid",
          message:
            "Assign to an active support, sales, operations, finance, management or super admin user.",
        };
    }
    if (c.assigned_user_id === userId) return { kind: "ok" };
    await sql`
      UPDATE conversation SET assigned_user_id = ${userId} WHERE id = ${id}`;
    await writeAudit({
      userId: viewer.id,
      action: "update",
      entity: "conversation",
      entityId: id,
      before: { assignedUserId: c.assigned_user_id },
      after: { assignedUserId: userId },
    });
    await announceInboxChange();
    return { kind: "ok" };
  });
}

export async function setConversationStatus(
  viewer: Viewer,
  id: string,
  status: ConversationStatus,
): Promise<InboxWriteResult> {
  if (!CONVERSATION_STATUSES.includes(status))
    return { kind: "invalid", message: "Unknown status." };
  return withConversation(viewer, id, async (c) => {
    if (c.status === status) return { kind: "ok" };
    await db()`UPDATE conversation SET status = ${status} WHERE id = ${id}`;
    await writeAudit({
      userId: viewer.id,
      action: "update",
      entity: "conversation",
      entityId: id,
      before: { status: c.status },
      after: { status },
    });
    await announceInboxChange();
    return { kind: "ok" };
  });
}

// "Make enquiry": the agent picks the category; the team and assignee follow
// from it and the rules. The deadline counts from the customer's last
// message, not from when the agent clicked.
export async function enquiryFromConversation(
  viewer: Viewer,
  id: string,
  input: { category: string; subject: string },
): Promise<CreateResult | { kind: "not_found" }> {
  let found: Record<string, unknown> | null = null;
  const seen = await withConversation(viewer, id, async (c) => {
    found = c;
    return { kind: "ok" };
  });
  if (seen.kind !== "ok" || !found) return { kind: "not_found" };
  const c = found as {
    person_id: string;
    channel: ConversationChannel;
    last_inbound_at: Date | null;
  };
  return createEnquiry(
    {
      personId: c.person_id,
      conversationId: id,
      channel: c.channel,
      category: input.category,
      subject: input.subject,
      receivedAt: c.last_inbound_at ?? new Date(),
    },
    viewer,
  );
}

// Who a conversation can be assigned to.
export async function inboxAgents(): Promise<{ id: string; name: string }[]> {
  const rows = await db()`
    SELECT id, full_name FROM app_user
    WHERE is_active AND role_code = ANY(${[...SEE_ALL]})
    ORDER BY full_name`;
  return rows.map((r) => ({ id: r.id as string, name: r.full_name as string }));
}
