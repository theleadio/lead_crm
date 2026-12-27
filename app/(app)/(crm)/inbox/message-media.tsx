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

  useEffect(() => {
    if (!auto || !holder.current) return;
    const el = holder.current;
    let cancelled = false;
    const seen = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      seen.disconnect();
      // One at a time: the next waits for this one to finish.
      void inTurn(async () => {
        if (cancelled) return;
        const res = await fetch(src).catch(() => null);
        if (cancelled) return;
        if (res?.ok) setShown(URL.createObjectURL(await res.blob()));
        else
          setFailed(
            res?.status === 404
              ? "WhatsApp no longer has this picture."
              : "Couldn't load this picture. Reload to try again.",
          );
      });
    });
    seen.observe(el);
    return () => {
      cancelled = true;
      seen.disconnect();
    };
  }, [auto, src]);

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
            {failed}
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
              "This voice message can't be played here. Try Download, or WhatsApp may no longer have it.",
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
