"use client";

import { useState } from "react";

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

  // Opening is the request: a failed load says why, from the element's error.
  function show() {
    setFailed(null);
    setOpen(true);
  }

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
      {(kind === "image" || kind === "sticker") && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt="Picture sent on WhatsApp"
          className="max-h-80 max-w-full rounded-md"
          onError={() => {
            setOpen(false);
            setFailed(
              "This picture can't be opened. WhatsApp may no longer have it.",
            );
          }}
        />
      )}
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
