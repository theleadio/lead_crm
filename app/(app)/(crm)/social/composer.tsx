"use client";

import { useRef, useState } from "react";

// The words, link, channels and time of a post, with a live preview, a
// character count per channel, emoji and hashtag helpers and quick times.
// It renders the same named fields the page's form already submits (body,
// link, channels, when), so the save action is unchanged.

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
const COLOUR: Record<string, string> = {
  facebook: "#1877f2",
  instagram: "#c13584",
  linkedin: "#0a66c2",
  tiktok: "#111111",
  youtube: "#ff0000",
  x: "#444444",
};
const LETTER: Record<string, string> = {
  facebook: "f",
  instagram: "ig",
  linkedin: "in",
  tiktok: "tt",
  youtube: "yt",
  x: "X",
};
const EMOJI = ["🚀", "🔥", "✨", "🎓", "🤖", "💡", "📅", "👉", "✅", "🎉"];
const TAGS = ["#AI", "#LEAD", "#AIAutomation", "#VibeCoding", "#Malaysia"];

const pad = (n: number) => String(n).padStart(2, "0");
// A Malaysia-time (UTC+8) value for a datetime-local box, `days` from today.
function myt(days: number, hour: number): string {
  const d = new Date(Date.now() + 8 * 3600 * 1000 + days * 86400 * 1000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(hour)}:00`;
}

export function Composer({
  channels,
  initialBody,
  initialLink,
  initialChannels,
  initialWhen,
  maxBody,
  firstImage,
  inputClass,
}: {
  channels: Chan[];
  initialBody: string;
  initialLink: string;
  initialChannels: string[];
  initialWhen: string;
  maxBody: number;
  firstImage: string | null;
  inputClass: string;
}) {
  const [body, setBody] = useState(initialBody);
  const [link, setLink] = useState(initialLink);
  const [chosen, setChosen] = useState<string[]>(initialChannels);
  const [when, setWhen] = useState(initialWhen);
  const [view, setView] = useState<string | null>(null);
  const ta = useRef<HTMLTextAreaElement>(null);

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

  const previewChan =
    view && chosen.includes(view) ? view : (chosen[0] ?? "facebook");
  const label = channels.find((c) => c.id === previewChan)?.label ?? "Post";
  const text = [body, link && !body.includes(link) ? link : ""]
    .filter(Boolean)
    .join("\n\n");
  const chip =
    "border-line hover:bg-surface-muted h-8 cursor-pointer rounded-lg border px-2 text-sm";

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="space-y-5">
        <div className="text-sm">
          <label htmlFor="post-body" className="font-medium">
            Text
          </label>
          <div className="mt-1 flex flex-wrap items-center gap-1">
            {EMOJI.map((e) => (
              <button
                key={e}
                type="button"
                className={chip}
                onClick={() => insert(e)}
                aria-label={`Add ${e}`}
              >
                {e}
              </button>
            ))}
            <span className="text-ink-muted mx-1 text-xs">Hashtags</span>
            {TAGS.map((t) => (
              <button
                key={t}
                type="button"
                className={chip}
                onClick={() => insert(t)}
              >
                {t}
              </button>
            ))}
          </div>
          <textarea
            id="post-body"
            ref={ta}
            name="body"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={8}
            maxLength={maxBody}
            className={`${inputClass} mt-1 w-full`}
          />
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs">
            {chosen.length === 0 && (
              <span className="text-ink-muted">
                {text.length} characters. Tick a channel to see its limit.
              </span>
            )}
            {chosen.map((id) => {
              const lim = LIMIT[id];
              const over = lim !== undefined && text.length > lim;
              return (
                <span
                  key={id}
                  className={
                    over ? "text-danger font-medium" : "text-ink-muted"
                  }
                >
                  {channels.find((c) => c.id === id)?.label}: {text.length}
                  {lim !== undefined ? ` / ${lim.toLocaleString()}` : ""}
                  {over ? " (too long)" : ""}
                </span>
              );
            })}
          </div>
        </div>

        <label className="block text-sm">
          <span className="font-medium">Link (optional)</span>
          <span className="text-ink-muted block">
            On a post with images, Facebook shows the link inside the text.
          </span>
          <input
            name="link"
            type="url"
            value={link}
            onChange={(e) => setLink(e.target.value)}
            placeholder="https://"
            className={`${inputClass} mt-1 w-full`}
          />
        </label>

        <fieldset className="text-sm">
          <legend className="font-medium">Channels</legend>
          <div className="mt-1 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {channels.map((c) => {
              const on = chosen.includes(c.id);
              return (
                <label
                  key={c.id}
                  className={`flex cursor-pointer items-center gap-3 rounded-xl border p-2.5 ${on ? "border-ink" : "border-line"}`}
                >
                  <input
                    type="checkbox"
                    name="channels"
                    value={c.id}
                    checked={on}
                    onChange={() => toggle(c.id)}
                    className="sr-only"
                  />
                  <span
                    aria-hidden="true"
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white"
                    style={{ background: COLOUR[c.id] ?? "#444" }}
                  >
                    {LETTER[c.id] ?? c.label[0]}
                  </span>
                  <span className="min-w-0">
                    <span className="block font-medium">{c.label}</span>
                    <span className="text-ink-muted block text-xs">
                      {c.auto ? "automatic when set up" : "by hand"}
                    </span>
                  </span>
                  <span aria-hidden="true" className="ml-auto text-base">
                    {on ? "✓" : ""}
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>

        <div className="text-sm">
          <label htmlFor="post-when" className="font-medium">
            Date and time (Malaysia time)
          </label>
          <input
            id="post-when"
            name="when"
            type="datetime-local"
            value={when}
            onChange={(e) => setWhen(e.target.value)}
            className={`${inputClass} mt-1 block`}
          />
          <div className="mt-2 flex flex-wrap items-center gap-1">
            <span className="text-ink-muted mr-1 text-xs">Quick times</span>
            {[
              ["Today 8 PM", 0, 20],
              ["Tomorrow 10 AM", 1, 10],
              ["Tomorrow 8 PM", 1, 20],
              ["In 3 days, 12 PM", 3, 12],
              ["Next week, 10 AM", 7, 10],
            ].map(([l, d, h]) => (
              <button
                key={l as string}
                type="button"
                className={chip}
                onClick={() => setWhen(myt(d as number, h as number))}
              >
                {l}
              </button>
            ))}
            {when && (
              <button
                type="button"
                className={`${chip} text-ink-muted`}
                onClick={() => setWhen("")}
              >
                Clear
              </button>
            )}
          </div>
          <p className="text-ink-muted mt-1 text-xs">
            Quick times are only shortcuts, not a recommendation of the best
            time to post.
          </p>
        </div>
      </div>

      <aside
        aria-label="Post preview"
        className="lg:sticky lg:top-4 lg:self-start"
      >
        <div className="mb-2 flex flex-wrap gap-1">
          {chosen.length === 0 ? (
            <span className="text-sm font-medium">Preview</span>
          ) : (
            chosen.map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => setView(id)}
                aria-pressed={previewChan === id}
                className={`cursor-pointer rounded-lg border px-2 py-1 text-xs ${previewChan === id ? "border-ink font-medium" : "border-line text-ink-muted"}`}
              >
                {channels.find((c) => c.id === id)?.label}
              </button>
            ))
          )}
        </div>
        <div className="rounded-2xl border border-neutral-300 bg-white p-3 text-[13px] text-neutral-900">
          <div className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="flex h-8 w-8 items-center justify-center rounded-full bg-[#3d3d3d] text-xs font-bold text-[#fbe33b]"
            >
              L
            </span>
            <div>
              <div className="font-semibold">LEAD</div>
              <div className="text-xs text-neutral-500">{label} · Just now</div>
            </div>
          </div>
          <p className="mt-2 break-words whitespace-pre-wrap">
            {text || (
              <span className="text-neutral-400">
                Your text shows here as you type.
              </span>
            )}
          </p>
          {firstImage && (
            // eslint-disable-next-line @next/next/no-img-element -- preview of an already-uploaded library image
            <img
              src={firstImage}
              alt=""
              className="mt-2 w-full rounded-lg object-cover"
            />
          )}
        </div>
        <p className="text-ink-muted mt-1 text-xs">
          A simple preview. Each network may crop or wrap it a little
          differently. Images show as picked when the page loaded.
        </p>
      </aside>
    </div>
  );
}
