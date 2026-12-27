"use client";

import { useEffect, useRef, useState } from "react";

// A picture, voice message or file of a WhatsApp message. Nothing is fetched
// until staff press the button (a chat can hold many), and the file is opened
// through the CRM (/api/inbox/media), never from a public link.
const LABEL = {
  image: "Show picture",
  audio: "Play voice message",
  video: "Play video",
  document: "Download file",
  sticker: "Show sticker",
} as const;

// Pictures load by themselves when they scroll into view, three at a time
// (each is a call to WATI through the CRM), and the browser keeps them for the
// session (Cache-Control on the route). A picture that is not ready waits for
// its retry outside the line, so it never holds up the others. Voice, video
// and files wait for a press.
const AT_ONCE = 3;
let active = 0;
const waiting: (() => void)[] = [];
async function inTurn<T>(load: () => Promise<T>): Promise<T> {
  if (active >= AT_ONCE) await new Promise<void>((r) => waiting.push(r));
  active++;
  try {
    return await load();
  } finally {
    active--;
    waiting.shift()?.();
  }
}

export function MessageMedia({
  messageId,
  kind,
  eager = false,
}: {
  messageId: string;
  kind: keyof typeof LABEL;
  // The newest pictures of a chat load as soon as it opens, even where the
  // message area is too small to show them yet; older ones load on scroll.
  eager?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const src = `/api/inbox/media/${messageId}`;
  const auto = kind === "image" || kind === "sticker";
  const holder = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState<string | null>(null);
  // Pressed on "Try again": loads the picture once more.
  const [tries, setTries] = useState(0);
  // Set once the picture is on screen, so a change of `eager` (a newer
  // message arrived) never loads it twice.
  const loaded = useRef(false);

  useEffect(() => {
    if (!auto || !holder.current || loaded.current) return;
    const el = holder.current;
    let cancelled = false;
    const load = () => {
      void (async () => {
        // A picture that has only just arrived may not be ready: try a few
        // times, a few seconds apart, before asking staff to try again. Only
        // the request is in the line; the wait between tries is not.
        for (let attempt = 0; attempt < 5; attempt++) {
          if (cancelled) return;
          const got = await inTurn(async () => {
            const res = await fetch(src).catch(() => null);
            return {
              ok: Boolean(res?.ok),
              status: res?.status ?? 0,
              blob: res?.ok ? await res.blob() : null,
            };
          });
          if (cancelled) return;
          if (got.ok && got.blob) {
            loaded.current = true;
            setShown(URL.createObjectURL(got.blob));
            return;
          }
          if (got.status === 404) {
            setFailed("WhatsApp no longer has this picture.");
            return;
          }
          if (attempt < 4)
            await new Promise((r) => setTimeout(r, 3000 * (attempt + 1)));
        }
        setFailed("This picture isn't ready yet.");
      })();
    };
    if (eager) {
      load();
      return () => {
        cancelled = true;
      };
    }
    const seen = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      seen.disconnect();
      load();
    });
    seen.observe(el);
    return () => {
      cancelled = true;
      seen.disconnect();
    };
  }, [auto, src, tries, eager]);

  useEffect(
    () => () => {
      if (shown) URL.revokeObjectURL(shown);
    },
    [shown],
  );

  // Opening is the request: a failed load says why, from the element's error.
  function show() {
    setFailed(null);
    setOpen(true);
  }

  if (auto)
    return (
      <div ref={holder} className="mt-1 min-h-8">
        {shown ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={shown}
            alt="Picture sent on WhatsApp"
            className="max-h-80 max-w-full rounded-md"
          />
        ) : failed ? (
          <p role="alert" className="text-danger text-xs">
            {failed}{" "}
            {!failed.includes("no longer") && (
              <button
                type="button"
                className="text-blue-ink underline"
                onClick={() => {
                  setFailed(null);
                  setTries(tries + 1);
                }}
              >
                Try again
              </button>
            )}
          </p>
        ) : (
          <p className="text-ink-muted text-xs">Loading picture…</p>
        )}
      </div>
    );

  // A document is only ever a download, never opened in the page.
  if (kind === "document")
    return (
      <a
        className="text-blue-ink mt-1 block text-sm underline"
        href={`${src}?download=1`}
      >
        Download file
      </a>
    );

  if (!open)
    return (
      <div className="mt-1">
        <button
          type="button"
          className="text-blue-ink text-sm underline"
          onClick={show}
        >
          {LABEL[kind]}
        </button>
        {failed && (
          <p role="alert" className="text-danger mt-1 text-xs">
            {failed}
          </p>
        )}
      </div>
    );

  return (
    <div className="mt-1 space-y-1">
      {kind === "audio" && (
        <audio
          controls
          autoPlay
          preload="none"
          src={src}
          className="max-w-full"
          onError={() => {
            setOpen(false);
            setFailed(
              "This voice message can't be played yet. Press Play to try again, or Download.",
            );
          }}
        />
      )}
      {kind === "video" && (
        <video
          controls
          preload="none"
          src={src}
          className="max-h-80 max-w-full rounded-md"
          onError={() => {
            setOpen(false);
            setFailed("This video can't be played here.");
          }}
        />
      )}
      <a
        className="text-blue-ink block text-xs underline"
        href={`${src}?download=1`}
      >
        Download
      </a>
    </div>
  );
}
