"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Heart,
  ImagePlus,
  Link as LinkIcon,
  MessageCircle,
  MoreHorizontal,
  Repeat2,
  Send,
  Share2,
  Smile,
  ThumbsUp,
  X,
} from "lucide-react";
import { upload, UploadButton, type PickerImage } from "./media-picker";
import { SubmitButton } from "./submit-button";
import { button, ghostButton } from "../ui";

// The post composer: write once on the left, see every picked channel side
// by side on the right, and pick the time in the bar along the bottom. It
// renders the same named fields the page's form has always submitted (body,
// link, channels, mediaIds, when, intent), so the save action is unchanged.

// Closes a popover on a click outside it.
function useDismiss(
  ref: React.RefObject<HTMLElement | null>,
  open: boolean,
  close: () => void,
) {
  useEffect(() => {
    if (!open) return;
    const on = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close();
    };
    document.addEventListener("mousedown", on);
    return () => document.removeEventListener("mousedown", on);
  }, [ref, open, close]);
}

// Width divided by height of each picked image, once the browser has it.
function useRatios(images: PickerImage[]): Record<string, number> {
  const [ratios, setRatios] = useState<Record<string, number>>({});
  const urls = images.map((i) => i.url).join("\n");
  useEffect(() => {
    let live = true;
    for (const url of urls ? urls.split("\n") : []) {
      const el = new Image();
      el.onload = () => {
        if (live && el.naturalHeight)
          setRatios((r) => ({
            ...r,
            [url]: el.naturalWidth / el.naturalHeight,
          }));
      };
      el.src = url;
    }
    return () => {
      live = false;
    };
  }, [urls]);
  return ratios;
}

type Chan = { id: string; label: string; auto: boolean };

// Rough public limits. They are guides, not checks: the planner never
// blocks a post for being long. Worth verifying against each network's
// current rules before relying on them.
const LIMIT: Record<string, number> = {
  facebook: 63206,
  instagram: 2200,
  linkedin: 3000,
  tiktok: 2200,
  youtube: 5000,
  x: 280,
};
const BADGE: Record<string, { bg: string; text: string }> = {
  facebook: { bg: "#1877f2", text: "f" },
  instagram: {
    bg: "linear-gradient(45deg,#f58529,#dd2a7b,#8134af)",
    text: "ig",
  },
  linkedin: { bg: "#0a66c2", text: "in" },
  tiktok: { bg: "#111111", text: "tt" },
  youtube: { bg: "#ff0000", text: "yt" },
  x: { bg: "#000000", text: "X" },
};
const EMOJI = [
  "🚀",
  "🔥",
  "✨",
  "🎓",
  "🤖",
  "💡",
  "📅",
  "👉",
  "✅",
  "🎉",
  "📍",
  "⏰",
  "💻",
  "🧠",
  "⭐",
  "🙌",
  "📣",
  "🎯",
  "📈",
  "🤝",
  "👀",
  "💪",
  "🇲🇾",
  "❤️",
];
const TAGS = ["#AI", "#LEAD", "#AIAutomation", "#VibeCoding", "#Malaysia"];

const pad = (n: number) => String(n).padStart(2, "0");
// A Malaysia-time (UTC+8) value for a datetime-local box, `days` from today.
function myt(days: number, hour: number): string {
  const d = new Date(Date.now() + 8 * 3600 * 1000 + days * 86400 * 1000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(hour)}:00`;
}
// "Mon 14 Dec, 8:00 PM" for a datetime-local value (already Malaysia time).
function says(v: string): string {
  const m = v.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!m) return "";
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));
  return new Intl.DateTimeFormat("en-MY", {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  }).format(d);
}

function Badge({ id, size = 22 }: { id: string; size?: number }) {
  const b = BADGE[id] ?? { bg: "#444", text: id[0] };
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center rounded-md font-extrabold text-white"
      style={{
        background: b.bg,
        width: size,
        height: size,
        fontSize: size * 0.42,
        boxShadow:
          id === "x" || id === "tiktok" ? "inset 0 0 0 1px #444" : undefined,
      }}
    >
      {b.text}
    </span>
  );
}

// The words with hashtags and links coloured, as each network shows them.
function Rich({ text, tint }: { text: string; tint: string }) {
  const parts = text.split(/(#[\p{L}\p{N}_]+|https?:\/\/\S+)/u);
  return (
    <>
      {parts.map((p, i) =>
        i % 2 ? (
          <span key={i} style={{ color: tint }}>
            {p.startsWith("http")
              ? p.replace(/^https?:\/\//, "").slice(0, 34) +
                (p.length > 42 ? "…" : "")
              : p}
          </span>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </>
  );
}

function Photos({
  images,
  className = "",
  natural = false,
}: {
  images: PickerImage[];
  className?: string;
  natural?: boolean;
}) {
  if (!images.length) return null;
  return (
    <div className={`relative overflow-hidden bg-neutral-200 ${className}`}>
      {/* eslint-disable-next-line @next/next/no-img-element -- library image */}
      <img
        src={images[0].url}
        alt=""
        className={
          natural
            ? "block h-auto max-h-[420px] w-full object-cover"
            : "h-full w-full object-cover"
        }
      />
      {images.length > 1 && (
        <span className="absolute top-2 right-2 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-semibold text-white">
          1/{images.length}
        </span>
      )}
    </div>
  );
}

function Avatar({ size = 32 }: { size?: number }) {
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center rounded-full bg-[#2b2d35]"
      style={{ width: size, height: size }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- the LEAD mark */}
      <img
        src="/brand/lead-mark.png"
        alt=""
        style={{ width: size * 0.62, height: size * 0.62 }}
      />
    </span>
  );
}

// One channel's look. A simple likeness, not the network's exact layout.
function Preview({
  id,
  text,
  images,
  when,
}: {
  id: string;
  text: string;
  images: PickerImage[];
  when: string;
}) {
  const time = when ? says(when) : "Just now";
  const empty = <span className="text-neutral-400">Your words show here.</span>;
  if (id === "x") {
    return (
      <div className="rounded-2xl border border-[#2f3336] bg-black p-3 text-[13px] text-[#e7e9ea]">
        <div className="flex gap-2.5">
          <Avatar size={34} />
          <div className="min-w-0 flex-1">
            <div>
              <b>LEAD</b> <span className="text-[#71767b]">· {time}</span>
            </div>
            <p className="mt-0.5 break-words whitespace-pre-wrap">
              {text ? <Rich text={text} tint="#1d9bf0" /> : empty}
            </p>
            <Photos
              images={images}
              className="mt-2 aspect-video rounded-xl border border-[#2f3336]"
            />
            <div className="mt-2 flex justify-between pr-6 text-[#71767b] [&_svg]:size-4">
              <MessageCircle />
              <Repeat2 />
              <Heart />
              <Share2 />
            </div>
          </div>
        </div>
      </div>
    );
  }
  if (id === "instagram") {
    return (
      <div className="overflow-hidden rounded-2xl bg-white text-[13px] text-[#262626]">
        <div className="flex items-center gap-2 p-2.5">
          <span
            className="rounded-full p-[2px]"
            style={{ background: BADGE.instagram.bg }}
          >
            <span className="block rounded-full bg-white p-[2px]">
              <Avatar size={26} />
            </span>
          </span>
          <b className="text-[13px]">LEAD</b>
          <MoreHorizontal className="ml-auto size-4" />
        </div>
        {images.length ? (
          <Photos images={images} className="aspect-square" />
        ) : (
          <div className="flex aspect-square items-center justify-center bg-neutral-100 px-6 text-center text-xs text-neutral-500">
            Instagram needs at least one image.
          </div>
        )}
        <div className="flex gap-3 p-2.5 [&_svg]:size-5">
          <Heart />
          <MessageCircle />
          <Send />
        </div>
        <div className="px-2.5 pb-3">
          <p className="line-clamp-2 break-words">
            <b>LEAD</b> {text ? <Rich text={text} tint="#00376b" /> : empty}
          </p>
        </div>
      </div>
    );
  }
  if (id === "tiktok" || id === "youtube") {
    return (
      <div className="relative aspect-[9/14] overflow-hidden rounded-2xl bg-neutral-900 text-white">
        {images.length ? (
          <Photos images={images} className="absolute inset-0" />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center px-6 text-center text-xs text-neutral-400">
            {id === "youtube" ? "YouTube" : "TikTok"} needs a video. Post it by
            hand.
          </div>
        )}
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent p-3 pt-10 text-[12.5px]">
          <b>LEAD</b>
          <p className="mt-0.5 line-clamp-3 break-words whitespace-pre-wrap">
            {text ? <Rich text={text} tint="#ffffff" /> : null}
          </p>
        </div>
      </div>
    );
  }
  // Facebook and LinkedIn: a white feed card.
  const li = id === "linkedin";
  return (
    <div className="overflow-hidden rounded-2xl bg-white text-[13px] text-[#1c1e21]">
      <div className="flex items-center gap-2 p-2.5">
        <Avatar size={36} />
        <div className="min-w-0">
          <b>LEAD</b>
          <div className="text-[11px] text-[#65676b]">
            {li ? "Company page · " : ""}
            {time}
          </div>
        </div>
        <MoreHorizontal className="ml-auto size-4 text-[#65676b]" />
      </div>
      <p className="px-2.5 pb-2.5 break-words whitespace-pre-wrap">
        {text ? <Rich text={text} tint={li ? "#0a66c2" : "#1d4ed8"} /> : empty}
      </p>
      <Photos images={images} natural />
      <div className="flex justify-around border-t border-[#e4e6eb] py-2 text-[12px] font-semibold text-[#65676b] [&_svg]:size-4">
        <span className="flex items-center gap-1.5">
          <ThumbsUp /> Like
        </span>
        <span className="flex items-center gap-1.5">
          <MessageCircle /> Comment
        </span>
        <span className="flex items-center gap-1.5">
          <Share2 /> Share
        </span>
      </div>
    </div>
  );
}

export function Composer({
  channels,
  initialBody,
  initialLink,
  initialChannels,
  initialWhen,
  maxBody,
  library,
  selectedMedia,
  maxImages,
  scheduled,
}: {
  channels: Chan[];
  initialBody: string;
  initialLink: string;
  initialChannels: string[];
  initialWhen: string;
  maxBody: number;
  library: PickerImage[];
  selectedMedia: PickerImage[];
  maxImages: number;
  scheduled: boolean;
}) {
  const [body, setBody] = useState(initialBody);
  const [link, setLink] = useState(initialLink);
  const [chosen, setChosen] = useState<string[]>(initialChannels);
  const [when, setWhen] = useState(initialWhen);
  const [emoji, setEmoji] = useState(false);
  const [libOpen, setLibOpen] = useState(false);
  const [items, setItems] = useState<PickerImage[]>(() => {
    const seen = new Set(selectedMedia.map((s) => s.id));
    return [...selectedMedia, ...library.filter((l) => !seen.has(l.id))];
  });
  const [media, setMedia] = useState<string[]>(selectedMedia.map((s) => s.id));
  const [dropError, setDropError] = useState<string | null>(null);
  const [dropOver, setDropOver] = useState(false);
  const ta = useRef<HTMLTextAreaElement>(null);
  const emojiRef = useRef<HTMLDivElement>(null);
  const closeEmoji = useCallback(() => setEmoji(false), []);
  useDismiss(emojiRef, emoji, closeEmoji);

  // Grow the text box with the words.
  useEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(150, el.scrollHeight)}px`;
  }, [body]);

  const insert = (t: string) => {
    const el = ta.current;
    const a = el?.selectionStart ?? body.length;
    const z = el?.selectionEnd ?? body.length;
    const sep =
      t.startsWith("#") && a > 0 && !/\s$/.test(body.slice(0, a)) ? " " : "";
    const next = body.slice(0, a) + sep + t + body.slice(z);
    setBody(next);
    const pos = a + sep.length + t.length;
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(pos, pos);
    });
  };
  const toggle = (id: string) =>
    setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
  const pick = (id: string) =>
    setMedia((m) =>
      m.includes(id)
        ? m.filter((x) => x !== id)
        : m.length >= maxImages
          ? m
          : [...m, id],
    );
  const shift = (i: number, d: -1 | 1) =>
    setMedia((m) => {
      const j = i + d;
      if (j < 0 || j >= m.length) return m;
      const next = [...m];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  async function onFiles(files: FileList) {
    setDropError(null);
    try {
      for (const f of Array.from(files)) {
        if (!/^image\/(jpeg|png)$/.test(f.type)) {
          setDropError("Only JPG or PNG images can be dropped here.");
          continue;
        }
        const img = await upload(f);
        setItems((i) => [img, ...i]);
        setMedia((m) => (m.length >= maxImages ? m : [...m, img.id]));
      }
    } catch (e) {
      setDropError(e instanceof Error ? e.message : "The upload failed.");
    }
  }

  const images = media
    .map((id) => items.find((x) => x.id === id))
    .filter((x): x is PickerImage => !!x);
  const ratios = useRatios(images);
  // Instagram takes images from 4:5 (tall) to 1.91:1 (wide). A hair of slack:
  // 1080 x 1350 and 1200 x 628 are the usual sizes at each end.
  const badShape = images.flatMap((img, i) => {
    const r = ratios[img.url];
    return r && (r < 0.795 || r > 1.915) ? [i + 1] : [];
  });
  const text = [body, link && !body.includes(link) ? link : ""]
    .filter(Boolean)
    .join("\n\n");
  const ordered = channels.filter((c) => chosen.includes(c.id));
  const tool =
    "text-ink-muted hover:bg-surface-sunken hover:text-ink inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-[13px] [&_svg]:size-4";
  const label =
    "text-ink-subtle text-[11px] font-semibold tracking-wider uppercase";

  return (
    <div className="border-line bg-surface-raised flex flex-col overflow-hidden rounded-2xl border lg:h-[calc(100dvh-9.5rem)] lg:min-h-[620px]">
      {chosen.map((id) => (
        <input key={id} type="hidden" name="channels" value={id} />
      ))}
      {media.map((id) => (
        <input key={id} type="hidden" name="mediaIds" value={id} />
      ))}

      <div className="grid min-h-0 flex-1 lg:grid-cols-[minmax(400px,500px)_minmax(0,1fr)]">
        {/* Left: write once */}
        <div className="border-line min-h-0 space-y-5 overflow-y-auto p-5 lg:border-r">
          <div>
            <label htmlFor="post-body" className={label}>
              Write once
            </label>
            <div
              ref={emojiRef}
              className="border-line-strong bg-surface focus-within:border-lead-blue/60 relative mt-2 rounded-xl border"
            >
              <textarea
                id="post-body"
                ref={ta}
                name="body"
                value={body}
                onChange={(e) => setBody(e.target.value)}
                maxLength={maxBody}
                placeholder="What do you want to say?"
                className="placeholder:text-ink-subtle block max-h-[420px] w-full resize-none bg-transparent px-4 pt-3.5 pb-2 text-[15px] leading-relaxed outline-none"
              />
              <div className="border-line flex items-center gap-0.5 border-t px-1.5 py-1">
                <button
                  type="button"
                  className={tool}
                  aria-expanded={emoji}
                  onClick={() => setEmoji((o) => !o)}
                >
                  <Smile /> Emoji
                </button>
                <button
                  type="button"
                  className={tool}
                  aria-expanded={libOpen}
                  onClick={() => setLibOpen((o) => !o)}
                >
                  <ImagePlus /> Images
                </button>
                <span className="text-ink-subtle ml-auto pr-2 text-xs">
                  {text.length.toLocaleString()} characters
                </span>
              </div>
              {emoji && (
                <div className="border-line-strong bg-surface-muted absolute top-full left-0 z-20 mt-1.5 w-[300px] rounded-xl border p-2.5 shadow-2xl">
                  <div className="grid grid-cols-8 gap-0.5">
                    {EMOJI.map((e) => (
                      <button
                        key={e}
                        type="button"
                        onClick={() => insert(e)}
                        aria-label={`Add ${e}`}
                        className="hover:bg-surface-sunken flex h-8 cursor-pointer items-center justify-center rounded-md text-lg"
                      >
                        {e}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              <span className="text-ink-subtle mr-0.5 text-xs">Hashtags</span>
              {TAGS.map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => insert(t)}
                  className="border-line bg-surface-muted text-ink-muted hover:text-ink hover:border-line-strong cursor-pointer rounded-full border px-2.5 py-0.5 text-[12.5px]"
                >
                  {t}
                </button>
              ))}
            </div>
          </div>

          <div>
            <h3 className={label}>Images and link</h3>
            <div
              className={`mt-2 rounded-xl border-2 border-dashed p-1 ${dropOver ? "border-lead-blue/60 bg-surface-muted" : "border-transparent"}`}
              onDragOver={(e) => {
                if (!e.dataTransfer.types.includes("Files")) return;
                e.preventDefault();
                setDropOver(true);
              }}
              onDragLeave={() => setDropOver(false)}
              onDrop={(e) => {
                if (!e.dataTransfer.files.length) return;
                e.preventDefault();
                setDropOver(false);
                void onFiles(e.dataTransfer.files);
              }}
            >
              <ol
                className="flex flex-wrap gap-2"
                aria-label="Images, in posting order"
              >
                {images.map((img, i) => (
                  <li
                    key={img.id}
                    className="group/img relative size-[76px] overflow-hidden rounded-lg"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element -- picked image */}
                    <img
                      src={img.url}
                      alt={img.name || `Image ${i + 1}`}
                      className="h-full w-full object-cover"
                    />
                    <span className="absolute top-1 left-1 rounded-full bg-black/60 px-1.5 text-[10px] font-semibold text-white">
                      {i + 1}
                    </span>
                    <button
                      type="button"
                      onClick={() => pick(img.id)}
                      aria-label="Remove image"
                      className="absolute top-1 right-1 flex size-5 cursor-pointer items-center justify-center rounded-full bg-black/70 text-white opacity-0 group-hover/img:opacity-100 focus:opacity-100 [&_svg]:size-3"
                    >
                      <X />
                    </button>
                    {images.length > 1 && (
                      <span className="absolute inset-x-1 bottom-1 flex justify-between opacity-0 group-hover/img:opacity-100 focus-within:opacity-100">
                        <button
                          type="button"
                          disabled={i === 0}
                          onClick={() => shift(i, -1)}
                          aria-label="Move earlier"
                          className="flex size-5 cursor-pointer items-center justify-center rounded-full bg-black/70 text-white disabled:invisible [&_svg]:size-3"
                        >
                          <ChevronLeft />
                        </button>
                        <button
                          type="button"
                          disabled={i === images.length - 1}
                          onClick={() => shift(i, 1)}
                          aria-label="Move later"
                          className="flex size-5 cursor-pointer items-center justify-center rounded-full bg-black/70 text-white disabled:invisible [&_svg]:size-3"
                        >
                          <ChevronRight />
                        </button>
                      </span>
                    )}
                  </li>
                ))}
                {images.length < maxImages && (
                  <li>
                    <button
                      type="button"
                      onClick={() => setLibOpen((o) => !o)}
                      aria-expanded={libOpen}
                      className="border-line-strong text-ink-subtle hover:text-ink hover:border-ink-subtle flex size-[76px] cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border-[1.5px] border-dashed text-[11px] [&_svg]:size-4"
                    >
                      <ImagePlus /> Add
                    </button>
                  </li>
                )}
              </ol>
              {libOpen && (
                <div className="border-line bg-surface mt-2 rounded-xl border p-2.5">
                  <div className="flex items-center gap-2">
                    <span className="text-[13px] font-medium">
                      Image library
                    </span>
                    <span className="text-ink-subtle text-xs">
                      {media.length} of {maxImages} picked
                    </span>
                    <span className="ml-auto">
                      <UploadButton
                        label="Upload"
                        onUploaded={(img) => {
                          setItems((i) => [img, ...i]);
                          setMedia((m) =>
                            m.length >= maxImages ? m : [...m, img.id],
                          );
                        }}
                      />
                    </span>
                  </div>
                  {items.length === 0 ? (
                    <p className="text-ink-subtle mt-2 text-xs">
                      The library is empty. Upload an image, or drop JPG or PNG
                      files here.
                    </p>
                  ) : (
                    <ul className="mt-2 grid max-h-52 grid-cols-5 gap-1.5 overflow-y-auto">
                      {items.map((img) => {
                        const n = media.indexOf(img.id);
                        return (
                          <li key={img.id}>
                            <button
                              type="button"
                              onClick={() => pick(img.id)}
                              aria-pressed={n >= 0}
                              title={img.name || "Image"}
                              className={`relative block aspect-square w-full cursor-pointer overflow-hidden rounded-md border-2 ${n >= 0 ? "border-lead-blue" : "border-transparent"}`}
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element -- library thumbnail */}
                              <img
                                src={img.url}
                                alt={img.name || "Library image"}
                                className="h-full w-full object-cover"
                              />
                              {n >= 0 && (
                                <span className="bg-lead-blue text-on-blue absolute top-0.5 left-0.5 rounded-full px-1.5 text-[10px] font-semibold">
                                  {n + 1}
                                </span>
                              )}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  <p className="text-ink-subtle mt-1.5 text-xs">
                    They post in the order you pick them. You can also drop
                    files here.
                  </p>
                </div>
              )}
              {dropError && (
                <p role="alert" className="text-danger mt-1 text-xs">
                  {dropError}
                </p>
              )}
            </div>
            <div className="border-line bg-surface focus-within:border-lead-blue/60 mt-2 flex items-center gap-2 rounded-xl border px-3">
              <LinkIcon className="text-ink-subtle size-4 shrink-0" />
              <input
                name="link"
                type="url"
                value={link}
                onChange={(e) => setLink(e.target.value)}
                placeholder="Link (optional) https://"
                aria-label="Link (optional)"
                className="placeholder:text-ink-subtle h-10 min-w-0 flex-1 bg-transparent text-[13.5px] outline-none"
              />
            </div>
            <p className="text-ink-subtle mt-1 text-xs">
              On a post with images, Facebook shows the link inside the text.
              Links to thelead.io get a tracking tag by themselves when the post
              goes out, so its sign-ups are counted here. A link you tagged
              yourself stays as it is.
            </p>
          </div>

          <fieldset>
            <legend className={label}>Channels</legend>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {channels.map((c) => {
                const on = chosen.includes(c.id);
                return (
                  <label
                    key={c.id}
                    className={`has-focus-visible:outline-focus-ring flex h-11 cursor-pointer items-center gap-2 rounded-xl border px-2.5 text-[13px] transition-colors has-focus-visible:outline-2 ${on ? "border-line-strong bg-surface-muted text-ink" : "border-line text-ink-muted hover:text-ink"}`}
                  >
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={() => toggle(c.id)}
                      className="sr-only"
                    />
                    <Badge id={c.id} />
                    <span className="min-w-0 flex-1 truncate">{c.label}</span>
                    <span
                      aria-hidden
                      className={`flex size-[18px] shrink-0 items-center justify-center rounded-[5px] border-[1.5px] ${on ? "border-lead-blue bg-lead-blue text-on-blue" : "border-line-strong"}`}
                    >
                      {on && <Check className="size-3" strokeWidth={3.5} />}
                    </span>
                  </label>
                );
              })}
            </div>
            <p className="text-ink-subtle mt-1.5 text-xs">
              Facebook and Instagram post by themselves. For the others the
              planner reminds you to post by hand.
            </p>
          </fieldset>
        </div>

        {/* Right: every picked channel side by side */}
        <div className="min-h-0 overflow-y-auto bg-[#0a0b0e] p-5">
          <div className="flex items-center">
            <h3 className={label}>How it will look</h3>
            <span className="text-ink-subtle ml-auto text-xs">
              A simple likeness. Each network may crop or wrap a little
              differently.
            </span>
          </div>
          {ordered.length === 0 ? (
            <div className="border-line text-ink-subtle mt-4 flex h-64 items-center justify-center rounded-2xl border border-dashed text-sm">
              Tick a channel on the left to see the post here.
            </div>
          ) : (
            <div className="mt-4 grid [grid-template-columns:repeat(auto-fill,minmax(250px,1fr))] items-start gap-4">
              {ordered.map((c) => {
                const lim = LIMIT[c.id];
                const over = lim !== undefined && text.length > lim;
                const tight = lim !== undefined && lim <= 3000;
                return (
                  <section key={c.id} aria-label={`${c.label} preview`}>
                    <div className="mb-2 flex items-center gap-2 text-[13px]">
                      <Badge id={c.id} size={18} />
                      <span className="text-ink-muted">{c.label}</span>
                      <span
                        className={`ml-auto rounded-full px-2 py-0.5 text-[11px] font-medium ${c.auto ? "bg-success-soft text-success" : "bg-yellow-soft text-yellow-ink"}`}
                      >
                        {c.auto ? "Automatic" : "Post by hand"}
                      </span>
                    </div>
                    <Preview
                      id={c.id}
                      text={text}
                      images={images}
                      when={when}
                    />
                    {tight && (
                      <div className="mt-2 flex items-center gap-2">
                        <div className="bg-surface-sunken h-1 flex-1 overflow-hidden rounded-full">
                          <div
                            className={`h-full rounded-full ${over ? "bg-danger" : text.length / lim > 0.9 ? "bg-warning" : "bg-lead-blue"}`}
                            style={{
                              width: `${Math.min(100, (text.length / lim) * 100)}%`,
                            }}
                          />
                        </div>
                        <span
                          className={`text-xs ${over ? "text-danger font-medium" : "text-ink-subtle"}`}
                        >
                          {text.length.toLocaleString()} /{" "}
                          {lim.toLocaleString()}
                          {over ? " too long" : ""}
                        </span>
                      </div>
                    )}
                    {c.id === "instagram" && badShape.length > 0 && (
                      <p className="text-danger mt-1.5 text-xs">
                        Instagram will probably refuse image{" "}
                        {badShape.join(", ")}: it takes shapes from 4:5 (tall,
                        such as 1080 x 1350) to 1.91:1 (wide).
                      </p>
                    )}
                    {c.id === "instagram" && link && (
                      <p className="text-ink-subtle mt-1.5 text-xs">
                        Links in Instagram captions can&apos;t be clicked.
                      </p>
                    )}
                  </section>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Bottom: when, and save */}
      <div className="border-line bg-surface-raised flex flex-wrap items-center gap-2 border-t px-4 py-3">
        <CalendarDays className="text-ink-muted size-4" aria-hidden />
        <input
          id="post-when"
          name="when"
          type="datetime-local"
          value={when}
          onChange={(e) => setWhen(e.target.value)}
          aria-label="Date and time (Malaysia time)"
          className="border-line-strong bg-surface-muted focus-visible:outline-focus-ring h-9 rounded-lg border px-2.5 text-[13.5px] outline-none focus-visible:outline-2"
        />
        <span className="text-ink-subtle text-xs" title="Malaysia time">
          MYT
        </span>
        <span className="mx-1 flex flex-wrap gap-1">
          {(
            [
              ["Today 8 PM", 0, 20],
              ["Tomorrow 10 AM", 1, 10],
              ["Next week", 7, 10],
            ] as const
          ).map(([l, d, hr]) => {
            const v = myt(d, hr);
            return (
              <button
                key={l}
                type="button"
                onClick={() => setWhen(v)}
                className={`h-7 cursor-pointer rounded-full border px-2.5 text-xs ${when === v ? "border-lead-yellow/60 bg-yellow-soft text-yellow-ink" : "border-line text-ink-muted hover:text-ink"}`}
              >
                {l}
              </button>
            );
          })}
          {when && (
            <button
              type="button"
              onClick={() => setWhen("")}
              className="text-ink-subtle hover:text-ink h-7 cursor-pointer px-1.5 text-xs underline"
            >
              Clear
            </button>
          )}
        </span>
        <span className="flex-1" />
        <SubmitButton
          name="intent"
          value="draft"
          className={`${ghostButton} !h-9`}
        >
          {scheduled ? "Unschedule (back to draft)" : "Save draft"}
        </SubmitButton>
        <SubmitButton name="intent" value="schedule" className={button}>
          {scheduled
            ? "Save and keep scheduled"
            : ordered.length
              ? `Schedule for ${ordered.length} channel${ordered.length === 1 ? "" : "s"}`
              : "Schedule"}
        </SubmitButton>
      </div>
    </div>
  );
}
