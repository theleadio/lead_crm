import Link from "next/link";
import {
  type Channel,
  CHANNEL_LABEL,
  isReason,
  REASONS,
  STATE_LABEL,
  isAuto,
  mytTime,
  needsHand,
  postText,
  type PostState,
} from "@/lib/sales/social/planner";
import { bioLink, sourceLabel, taggedFor } from "@/lib/sales/social/links";
import type { PostSignups } from "@/lib/sales/social/signups";
import { CopyButton } from "./copy-button";
import { Badge, type Tone } from "../ui";
import type { Post, PostChannel } from "@/lib/sales/social/social";

// Pieces shared by the social planner pages.

export const RESULTS: Record<string, { text: string; ok: boolean }> = {
  saved: {
    text: "Saved as a draft. Nothing goes out until it is scheduled.",
    ok: true,
  },
  scheduled: {
    text: 'Scheduled. Facebook and Instagram posts go out on their own at about that time; other channels show up under "Needs you" when it\'s time to post them.',
    ok: true,
  },
  deleted: { text: "Post deleted.", ok: true },
  marked: { text: "Marked as posted.", ok: true },
  retrying: {
    text: "Sent back to the queue. It goes out on the next run.",
    ok: true,
  },
  uploaded: { text: "Image added to the library.", ok: true },
  removed: {
    text: "Image removed from the library. Posts that already use it keep it.",
    ok: true,
  },
  reply_saved: { text: "Rule saved.", ok: true },
  reply_deleted: { text: "Rule deleted.", ok: true },
  testers_saved: { text: "Testers saved.", ok: true },
  gone: { text: "That is gone. Someone may have deleted it.", ok: false },
  locked: {
    text: "Part of this post has already gone out, so it can't be changed or deleted.",
    ok: false,
  },
  invalid: {
    text: "That wasn't possible. Check the fields and try again.",
    ok: false,
  },
  forbidden: {
    text: "Only marketing, management and super_admin can use the social planner.",
    ok: false,
  },
};

export function ResultNote({
  code,
  why,
}: {
  code: string | undefined;
  why?: string;
}) {
  const r = code ? RESULTS[code] : undefined;
  if (!r) return null;
  return (
    <p
      role={r.ok ? "status" : "alert"}
      className={`mt-4 rounded-xl border px-4 py-3 text-sm ${r.ok ? "border-line bg-surface-muted" : "border-danger/40 bg-danger/5 text-danger"}`}
    >
      {!r.ok && isReason(why) ? REASONS[why] : r.text}
    </p>
  );
}

const TONE: Record<PostState, Tone> = {
  draft: "grey",
  scheduled: "blue",
  due: "amber",
  posting: "amber",
  posted: "green",
  partly_posted: "amber",
  failed: "red",
};
export const stateTone = (state: PostState): Tone => TONE[state];

export function StateBadge({ state }: { state: PostState }) {
  return <Badge tone={TONE[state]}>{STATE_LABEL[state]}</Badge>;
}

export const preview = (p: Post, n = 60) => {
  const t = p.body.replace(/\s+/g, " ").trim();
  if (!t)
    return p.media.length
      ? `(${p.media.length} image${p.media.length > 1 ? "s" : ""})`
      : "(empty)";
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

export const channelList = (p: Post) =>
  p.channels.map((c) => CHANNEL_LABEL[c.channel]).join(", ") || "No channel";

// Each channel as a small coloured square on calendar cards.
const CHIP: Record<Channel, { text: string; bg: string }> = {
  facebook: { text: "f", bg: "#1f4fa8" },
  instagram: { text: "ig", bg: "#a8326d" },
  linkedin: { text: "in", bg: "#135f8f" },
  tiktok: { text: "tt", bg: "#111111" },
  youtube: { text: "yt", bg: "#b31b1b" },
  x: { text: "x", bg: "#0a0a0a" },
};

export function ChannelChips({ p }: { p: Post }) {
  return (
    <span className="flex shrink-0 gap-0.5">
      {p.channels.map((c) => (
        <span
          key={c.channel}
          title={CHANNEL_LABEL[c.channel]}
          aria-label={CHANNEL_LABEL[c.channel]}
          className="grid size-3.5 place-items-center rounded text-[9px] leading-none font-bold text-white"
          style={{ background: CHIP[c.channel].bg }}
        >
          {CHIP[c.channel].text}
        </span>
      ))}
    </span>
  );
}

// One post as a small card on the calendar: its first image, its words and
// its channels. A failed post is red; a draft is faded.
export function PostChip({ p }: { p: Post }) {
  const failed = p.state === "failed";
  return (
    <Link
      href={`/social/${p.id}`}
      title={`${p.scheduledAt ? `${mytTime(p.scheduledAt)} · ` : ""}${STATE_LABEL[p.state]} · ${preview(p, 120)}`}
      className={`flex items-center gap-1.5 rounded-lg p-1 text-xs ${failed ? "bg-danger-soft ring-[#f3c4bf]" : "bg-surface ring-line hover:bg-hover-row"} ring-1 ring-inset ${p.state === "draft" ? "opacity-70" : ""}`}
    >
      {p.media[0] ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={p.media[0].url}
          alt=""
          className="size-[26px] shrink-0 rounded-md object-cover"
        />
      ) : (
        <span
          aria-hidden="true"
          className="from-lead-blue to-info size-[26px] shrink-0 rounded-md bg-gradient-to-br"
        />
      )}
      <span className="min-w-0 flex-1 truncate">
        {p.scheduledAt && (
          <span className="text-ink-muted">{mytTime(p.scheduledAt)} </span>
        )}
        {preview(p, 40)}
      </span>
      <ChannelChips p={p} />
    </Link>
  );
}

// "12 likes, 3 comments, 1 share", or "" while Meta hasn't been asked.
export function statsText(c: PostChannel): string {
  const n = (v: number | null, one: string, many: string) =>
    v === null ? null : `${v.toLocaleString()} ${v === 1 ? one : many}`;
  return [
    n(c.likes, "like", "likes"),
    n(c.comments, "comment", "comments"),
    n(c.shares, "share", "shares"),
  ]
    .filter(Boolean)
    .join(", ");
}

// An automatic post that is late may still go out by itself, so whoever posts
// it by hand has to say so, or it appears twice.
export function LateNote({ p, now }: { p: Post; now: Date }) {
  const late = p.channels.some(
    (c) => isAuto(c.channel) && needsHand(c, p.scheduledAt, now),
  );
  if (!late) return null;
  return (
    <p className="text-warn mt-1.5 text-xs">
      This one is late but may still go out by itself. If you post it by hand,
      press Mark posted first, or it could appear twice.
    </p>
  );
}

// A public storage link that downloads instead of opening (Supabase Storage
// takes ?download=<file name>).
const downloadUrl = (url: string, n: number) =>
  `${url}${url.includes("?") ? "&" : "?"}download=${encodeURIComponent(`lead-post-${n}${url.match(/\.(jpe?g|png)$/i)?.[0] ?? ""}`)}`;

// "5 opt-ins (Facebook Page 4, LinkedIn 1), 2 paid sign-ups"
export function signupsText(s: PostSignups): string {
  const n = (v: number, one: string) => `${v} ${one}${v === 1 ? "" : "s"}`;
  const by = s.bySource
    .map((b) => `${sourceLabel(b.source)} ${b.optIns}`)
    .join(", ");
  return `${n(s.optIns, "opt-in")}${by ? ` (${by})` : ""}, ${n(s.paid, "paid sign-up")}`;
}

// A tagged link for the Instagram bio or a story, where links can be clicked.
export function BioLink({ p }: { p: Post }) {
  const url = p.channels.some((c) => c.channel === "instagram")
    ? bioLink(p)
    : null;
  if (!url) return null;
  return (
    <div className="text-ink-muted mt-3 flex flex-wrap items-center gap-2 text-sm">
      Links in Instagram captions can&apos;t be clicked. For your bio or a
      story:
      <CopyButton text={url} label="Copy tracked link" />
    </div>
  );
}

// What a person needs to post by hand: the text (with the link) to copy, and
// the images to download, in order. The link is tagged with the channel, so
// two channels waiting get a button each.
export function HandKit({ p }: { p: Post }) {
  const now = new Date();
  const waiting = p.channels.filter(
    (c) =>
      c.status === "failed" ||
      (c.status === "pending" &&
        (!isAuto(c.channel) || needsHand(c, p.scheduledAt, now))),
  );
  const texts = (waiting.length ? waiting : p.channels).map((c) => {
    const t = taggedFor(p, c.channel);
    return { channel: c.channel, text: postText(t.body, t.link, true) };
  });
  const same = texts.every((t) => t.text === texts[0].text);
  return (
    <div className="flex flex-wrap items-center gap-2">
      {(same ? texts.slice(0, 1) : texts)
        .filter((t) => t.text)
        .map((t) => (
          <CopyButton
            key={t.channel}
            text={t.text}
            label={
              same ? "Copy text" : `Copy text for ${CHANNEL_LABEL[t.channel]}`
            }
          />
        ))}
      {p.media.map((m, i) => (
        <a
          key={m.id}
          href={downloadUrl(m.url, i + 1)}
          className="border-line rounded-lg border px-3 py-1 text-sm"
          rel="noopener noreferrer"
        >
          Image {i + 1}
        </a>
      ))}
    </div>
  );
}
