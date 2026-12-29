import { NoAccess } from "../ui";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { getCurrentUser } from "@/lib/auth/current-user";
import { listCategories } from "@/lib/enquiries/routing";
import {
  ENQUIRY_STATUS_BADGE,
  type EnquiryStatus,
} from "@/lib/enquiries/types";
import { formatDateTime } from "@/lib/format/date";
import {
  CONVERSATION_CHANNELS,
  conversationDetail,
  inboxAgents,
  listConversations,
  mayUseInbox,
  needsReplyCount,
  seesWholeInbox,
  type ConversationChannel,
  type ConversationDetail,
  type InboxFilter,
  type InboxItem,
} from "@/lib/inbox/service";
import { watiFromEnv } from "@/lib/wati/send";
import { whatChimpFromEnv } from "@/lib/whatchimp/client";
import { APP_NAME, appOf, OUR_NUMBERS } from "@/lib/whatsapp/numbers";
import { enquiryLabel } from "../enquiries/queue-view";
import { InboxLive } from "./live";
import { inboxRealtime } from "@/lib/realtime/inbox";
import { ReplyBox } from "./reply-box";
import { TemplateBox } from "./template-box";
import { MessageMedia } from "./message-media";
import { EmailReply } from "./email-reply";
import { NotSent } from "./not-sent";
import { MakeEnquiry, ThreadControls } from "./thread-actions";

// The inbox (migration 019, moved from lead_sales): conversations on the left,
// the open one on the right with the customer, its enquiries and "Make
// enquiry". The help form feeds it today; WhatsApp, Messenger, Instagram and
// email join it as each is connected. Replies are sent from here once a
// channel is connected (WATI first).

const CHANNEL_LABEL: Record<ConversationChannel, string> = {
  whatsapp: "WhatsApp",
  email: "Email",
  messenger: "Messenger",
  instagram: "Instagram",
  web_form: "Help form",
};

// "WhatsApp 6054": which of our numbers the chat is on.
const channelText = (c: {
  channel: ConversationChannel;
  businessPhone: string;
}) =>
  c.channel === "whatsapp"
    ? `WhatsApp ${c.businessPhone.slice(-4)}`
    : CHANNEL_LABEL[c.channel];

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function InboxPage(props: PageProps<"/inbox">) {
  const user = await getCurrentUser();
  if (!user) notFound();
  if (!(await mayUseInbox(user))) return <NoAccess />;
  const q = await props.searchParams;

  const channel =
    CONVERSATION_CHANNELS.find((c) => c === one(q.channel)) ?? "all";
  const number =
    channel === "whatsapp"
      ? (OUR_NUMBERS.find((n) => n === one(q.number)) ?? null)
      : null;
  const who =
    (["mine", "unassigned", "all"] as const).find((w) => w === one(q.who)) ??
    "all";
  const status =
    (["open", "closed", "all"] as const).find((s) => s === one(q.status)) ??
    "open";
  const needsReply = one(q.reply) === "1";
  const filter: InboxFilter = {
    channel,
    businessPhone: number,
    who,
    status,
    needsReply,
  };

  const selectedId = one(q.c);
  const [items, selected, waiting] = await Promise.all([
    listConversations(user, filter),
    selectedId ? conversationDetail(user, selectedId) : Promise.resolve(null),
    needsReplyCount(user, filter),
  ]);

  const params = (over: Record<string, string>) => {
    const p = new URLSearchParams({
      channel,
      number: number ?? "",
      who,
      status,
      ...(needsReply ? { reply: "1" } : {}),
      ...(selectedId ? { c: selectedId } : {}),
      ...over,
    });
    for (const [k, v] of [...p.entries()]) if (!v) p.delete(k);
    return `/inbox?${p}`;
  };

  return (
    // As WATI lays it out: the list and the chat side by side, filling the
    // screen below the top bar, each scrolling on its own; the reply box
    // stays at the bottom of the chat. 7rem = the shell's padding, top bar
    // and gap (app/(app)/(crm)/layout.tsx). On a short window (a laptop at
    // 125% zoom) the page scrolls instead of squeezing the messages to a
    // sliver: 40rem is the least height that leaves room to read.
    <div className="flex flex-col gap-3 lg:h-[calc(100dvh-7rem)] lg:min-h-[40rem]">
      <InboxLive realtime={inboxRealtime()} />
      <h1 className="text-xl font-semibold">Inbox</h1>
      {!seesWholeInbox(user.role) && (
        <p className="text-ink-muted text-sm">
          You see conversations linked to your teams&apos; enquiries.
        </p>
      )}

      <nav aria-label="Inbox filters" className="flex flex-wrap gap-2 text-sm">
        {(["all", "mine", "unassigned"] as const).map((w) => (
          <Chip key={w} href={params({ who: w, c: "" })} on={who === w}>
            {w === "all" ? "Everyone's" : w === "mine" ? "Mine" : "Unassigned"}
          </Chip>
        ))}
        <span className="border-line mx-1 border-l" />
        <Chip
          href={params({ reply: needsReply ? "" : "1", c: "" })}
          on={needsReply}
        >
          Needs reply
          {waiting > 0 && (
            <span className="bg-danger ml-1.5 inline-flex min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] leading-5 font-semibold text-white">
              <span aria-hidden="true">{waiting > 99 ? "99+" : waiting}</span>
              <span className="sr-only">{waiting} waiting for a reply</span>
            </span>
          )}
        </Chip>
        <span className="border-line mx-1 border-l" />
        {(["open", "closed", "all"] as const).map((s) => (
          <Chip key={s} href={params({ status: s, c: "" })} on={status === s}>
            {s === "all" ? "Any status" : s[0].toUpperCase() + s.slice(1)}
          </Chip>
        ))}
        <span className="border-line mx-1 border-l" />
        <Chip
          href={params({ channel: "all", number: "", c: "" })}
          on={channel === "all"}
        >
          All channels
        </Chip>
        {OUR_NUMBERS.map((n) => (
          <Chip
            key={n}
            href={params({ channel: "whatsapp", number: n, c: "" })}
            on={number === n}
          >
            {channelText({ channel: "whatsapp", businessPhone: n })}
          </Chip>
        ))}
        {CONVERSATION_CHANNELS.filter((ch) => ch !== "whatsapp").map((ch) => (
          <Chip
            key={ch}
            href={params({ channel: ch, number: "", c: "" })}
            on={channel === ch}
          >
            {CHANNEL_LABEL[ch]}
          </Chip>
        ))}
      </nav>

      <div className="grid gap-4 lg:min-h-0 lg:flex-1 lg:grid-cols-[360px_1fr]">
        <ConversationList
          items={items}
          selectedId={selectedId}
          hrefFor={(c) => params({ c })}
        />
        {selected ? (
          <Thread c={selected} />
        ) : (
          <div className="border-line bg-surface-raised hidden rounded-md border p-10 text-center lg:flex lg:flex-col lg:justify-center">
            <p className="font-medium">
              {selectedId
                ? "That conversation isn't available."
                : "Pick a conversation"}
            </p>
            <p className="text-ink-muted mt-1 text-sm">
              Help-form messages are here now. WhatsApp, Messenger, Instagram
              and email arrive as each channel is connected.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

function Chip({
  href,
  on,
  children,
}: {
  href: string;
  on: boolean;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      aria-current={on ? "page" : undefined}
      className={`inline-flex items-center rounded-full px-3 py-1 ${on ? "bg-blue-soft font-medium" : "hover:bg-surface-sunken"}`}
    >
      {children}
    </Link>
  );
}

function ConversationList({
  items,
  selectedId,
  hrefFor,
}: {
  items: InboxItem[];
  selectedId: string | undefined;
  hrefFor: (id: string) => string;
}) {
  if (items.length === 0)
    return (
      <div className="border-line bg-surface-raised rounded-md border p-8 text-center">
        <p className="font-medium">No conversations here</p>
        <p className="text-ink-muted mt-1 text-sm">Try another filter.</p>
      </div>
    );
  return (
    <ul className="border-line divide-line bg-surface-raised flex max-h-[60vh] flex-col divide-y overflow-y-auto rounded-md border lg:max-h-none lg:min-h-0">
      {items.map((i) => (
        <li key={i.id}>
          <Link
            href={hrefFor(i.id)}
            aria-current={i.id === selectedId ? "true" : undefined}
            className={`block px-4 py-3 text-sm ${i.id === selectedId ? "bg-blue-soft" : "hover:bg-surface-sunken"}`}
          >
            <span className="flex items-center justify-between gap-2">
              <span className="truncate font-medium">{i.personName}</span>
              <span className="text-ink-muted shrink-0 text-xs">
                {i.lastMessageAt ? formatDateTime(i.lastMessageAt) : ""}
              </span>
            </span>
            {/* One line: the labels never wrap, the assignee gives way. */}
            <span className="text-ink-muted mt-1 flex items-center gap-2 text-xs whitespace-nowrap">
              <span className="shrink-0">{channelText(i)}</span>
              {i.lastDirection === "in" && (
                <span className="bg-yellow-soft text-yellow-ink shrink-0 rounded-full px-2 py-0.5 leading-none font-medium">
                  Needs reply
                </span>
              )}
              {i.openEnquiries > 0 && (
                <span className="shrink-0">
                  {i.openEnquiries} open enquir
                  {i.openEnquiries > 1 ? "ies" : "y"}
                </span>
              )}
              <span className="ml-auto min-w-0 truncate">
                {i.assigneeName ?? "Unassigned"}
              </span>
            </span>
            {i.preview && (
              <span className="text-ink-muted mt-1 line-clamp-2 text-xs">
                {i.preview}
              </span>
            )}
          </Link>
        </li>
      ))}
    </ul>
  );
}

const captionOf = (body: string | null) =>
  (body ?? "").replace(/^\[\w+\]\s*/, "").trim();

async function Thread({ c }: { c: ConversationDetail }) {
  const app = c.channel === "whatsapp" ? appOf(c.businessPhone) : null;
  const wati = app === "wati" && Boolean(watiFromEnv());
  // Text replies work on both services; templates only through WATI so far.
  const canReply = wati || (app === "whatchimp" && Boolean(whatChimpFromEnv()));
  const [categories, agents] = await Promise.all([
    listCategories(),
    inboxAgents(),
  ]);
  const lastIn = [...c.messages].reverse().find((m) => m.direction === "in");
  // The newest pictures load when the chat opens; older ones on scroll.
  const eagerIds = new Set(
    [...c.messages]
      .reverse()
      .filter((m) => m.media === "image")
      .slice(0, 6)
      .map((m) => m.id),
  );
  const firstLine = (lastIn?.body ?? "").split(/\r?\n/)[0].trim().slice(0, 200);
  return (
    <div className="border-line bg-surface-raised flex min-w-0 flex-col rounded-md border lg:min-h-0">
      <header className="border-line flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
        <div className="min-w-0">
          <Link
            href={`/people/${c.person.id}`}
            className="font-semibold hover:underline"
          >
            {c.person.fullName}
          </Link>
          <p className="text-ink-muted truncate text-xs">
            {[channelText(c), c.person.email, c.person.phone]
              .filter(Boolean)
              .join(" · ")}
            {c.person.needsReview && " · flagged as a possible duplicate"}
          </p>
        </div>
        <ThreadControls
          conversationId={c.id}
          status={c.status}
          assignedUserId={c.assignedUserId}
          agents={agents}
          openEnquiries={
            c.enquiries.filter(
              (e) =>
                e.canOpen &&
                (e.status === "open" || e.status === "waiting_customer"),
            ).length
          }
        />
      </header>

      {/* The thread's enquiries, and "Make enquiry" folded away until
          wanted, so the chat keeps the room. */}
      <div className="border-line max-h-28 shrink-0 overflow-y-auto border-b px-4 py-2 text-sm">
        {c.enquiries.length > 0 && (
          <ul className="flex flex-col gap-1">
            {c.enquiries.map((e) => (
              <li key={e.id} className="flex min-w-0 items-center gap-2">
                {e.canOpen ? (
                  <Link
                    href={`/enquiries/${e.id}`}
                    className="text-blue-ink shrink-0 font-medium hover:underline"
                  >
                    {e.number}
                  </Link>
                ) : (
                  <span className="shrink-0 font-medium">{e.number}</span>
                )}
                <span className="min-w-0 truncate">
                  {e.subject ?? "(another team's enquiry)"}
                </span>
                <span className="text-ink-muted shrink-0 text-xs">
                  {e.teamName}
                </span>
                <Badge
                  variant={
                    ENQUIRY_STATUS_BADGE[e.status as EnquiryStatus] ??
                    "secondary"
                  }
                >
                  {enquiryLabel(e.status)}
                </Badge>
              </li>
            ))}
          </ul>
        )}
        <details className={c.enquiries.length > 0 ? "mt-1" : ""}>
          <summary className="text-blue-ink cursor-pointer text-sm font-medium">
            Make enquiry
          </summary>
          <MakeEnquiry
            conversationId={c.id}
            categories={categories.filter((cat) => cat.active)}
            suggestedCategory={c.suggestedCategory}
            defaultSubject={firstLine}
          />
        </details>
      </div>

      {/* Newest first in the markup + column-reverse: shows oldest at top
          but opens scrolled to the latest message, with no script. */}
      <ol className="flex max-h-[60vh] flex-col-reverse gap-3 overflow-y-auto p-4 lg:max-h-none lg:min-h-40 lg:flex-1">
        {[...c.messages].reverse().map((m) => (
          <li
            key={m.id}
            className={`max-w-[85%] rounded-md border px-4 py-2 text-sm ${m.direction === "in" ? "border-line bg-surface self-start" : "border-line bg-blue-soft self-end"}`}
          >
            {/* A file's own text is "[image]" etc.: its caption only. */}
            {(!m.media || captionOf(m.body)) && (
              <p className="break-words whitespace-pre-wrap">
                {m.media
                  ? captionOf(m.body)
                  : (m.body ?? <em className="text-ink-muted">Removed</em>)}
              </p>
            )}
            {m.media && (
              <MessageMedia
                messageId={m.id}
                kind={m.media}
                eager={eagerIds.has(m.id)}
              />
            )}
            {m.direction === "out" && m.status === "failed" && (
              <NotSent messageId={m.id} canResend={m.canResend} />
            )}
            {m.maybeSent && (
              <p className="text-warning mt-1 text-xs">
                No clear answer came back, so this may have been sent. Check the
                chat in {app ? APP_NAME[app] : "WhatsApp"} before sending it
                again.
              </p>
            )}
            <p className="text-ink-muted mt-1 text-xs">
              {/* Who sent it: a CRM user (here or in WATI), else WATI's bot
                  or a broadcast, else (older messages) just "LEAD". */}
              {m.direction === "out"
                ? `${m.senderName ?? (m.automated ? "Bot" : "LEAD")} · `
                : ""}
              {formatDateTime(m.sentAt)}
              {m.attachments > 0 &&
                ` · ${m.attachments} attachment${m.attachments > 1 ? "s" : ""}`}
            </p>
          </li>
        ))}
      </ol>

      <div className="border-line max-h-[40%] shrink-0 space-y-3 overflow-y-auto border-t p-4">
        {canReply && c.replyWindow === "open" && (
          <ReplyBox conversationId={c.id} />
        )}
        {/* Any time on WhatsApp; the way to reply once the window has
            closed. A name that is only the number greets as "there". */}
        {wati && (
          <TemplateBox
            conversationId={c.id}
            greetingName={
              /\p{L}/u.test(c.person.fullName) ? c.person.fullName : "there"
            }
            windowOpen={c.replyWindow === "open"}
            consentWarning={c.consentWarning}
          />
        )}

        {c.channel === "web_form" && (
          <EmailReply
            email={c.person.email}
            ticketNumber={c.enquiries.find((e) => e.canOpen)?.number ?? null}
            enquiryId={c.enquiries.find((e) => e.canOpen)?.id ?? null}
          />
        )}
        <p className="text-ink-muted text-xs">
          {c.channel === "web_form"
            ? "Help-form messages can't be answered inside the CRM yet: use Reply by email (opens your own email app)."
            : c.channel === "whatsapp" && c.messages.length === 0
              ? "No messages yet: WhatsApp needs an approved template to start the chat."
              : app === "whatchimp" && c.replyWindow === "closed"
                ? "The free-reply window has closed: send an approved template from WhatChimp."
                : c.replyWindow === "closed"
                  ? wati
                    ? "The free-reply window has closed: reply with an approved WATI template."
                    : "The free-reply window has closed: WhatsApp needs an approved template to reply."
                  : canReply
                    ? "Replies go out on WhatsApp from here."
                    : "Replies are sent from here once this channel is connected."}
        </p>
      </div>
    </div>
  );
}
