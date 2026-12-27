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

// Pictures load by themselves when they scroll into view, one at a time (each
// is a call to WATI through the CRM), and the browser keeps them for the
// session (Cache-Control on the route). Voice, video and files wait for a
// press.
let busy: Promise<unknown> = Promise.resolve();
function inTurn(load: () => Promise<unknown>) {
  const next = busy.then(load, load);
  busy = next.catch(() => undefined);
  return next;
}

export function MessageMedia({
  messageId,
  kind,
}: {
  messageId: string;
  kind: keyof typeof LABEL;
}) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const src = `/api/inbox/media/${messageId}`;
  const auto = kind === "image" || kind === "sticker";
  const holder = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState<string | null>(null);
  // Pressed on "Try again": loads the picture once more.
  const [tries, setTries] = useState(0);

  useEffect(() => {
    if (!auto || !holder.current) return;
    const el = holder.current;
    let cancelled = false;
    const seen = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      seen.disconnect();
      // One at a time: the next waits for this one to finish.
      void inTurn(async () => {
        // A picture that has only just arrived may not be ready: try a few
        // times, a few seconds apart, before asking staff to try again.
        for (let attempt = 0; attempt < 5; attempt++) {
          if (cancelled) return;
          const res = await fetch(src).catch(() => null);
          if (cancelled) return;
          if (res?.ok) {
            setShown(URL.createObjectURL(await res.blob()));
            return;
          }
          if (res?.status === 404) {
            setFailed("WhatsApp no longer has this picture.");
            return;
          }
          if (attempt < 4)
            await new Promise((r) => setTimeout(r, 3000 * (attempt + 1)));
        }
        setFailed("This picture isn't ready yet.");
      });
    });
    seen.observe(el);
    return () => {
      cancelled = true;
      seen.disconnect();
    };
  }, [auto, src, tries]);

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
