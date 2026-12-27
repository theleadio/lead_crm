"use client";

import { useEffect, useState } from "react";
import { newerBuild } from "@/lib/build-check";

// A tab left open across an update keeps running the old page until it is
// reloaded. Every few minutes (and when the tab comes back into view) this
// asks which build is live; if it is not the one this tab was loaded from, a
// small note offers a refresh. Nothing reloads by itself, so a half-typed
// reply is never lost. No note on a local run (no build id).
const EVERY_MS = 3 * 60 * 1000;
const MINE = process.env.NEXT_PUBLIC_BUILD_ID ?? "";

export function NewVersion() {
  const [stale, setStale] = useState(false);
  useEffect(() => {
    if (!MINE) return;
    let stopped = false;
    const ask = async () => {
      if (stopped || document.visibilityState !== "visible") return;
      try {
        const res = await fetch("/api/version", { cache: "no-store" });
        if (!res.ok) return;
        const { build } = (await res.json()) as { build: string };
        if (!stopped && newerBuild(MINE, build)) setStale(true);
      } catch {
        // Offline or a blip: asked again next time.
      }
    };
    const first = setTimeout(ask, 30_000);
    const timer = setInterval(ask, EVERY_MS);
    document.addEventListener("visibilitychange", ask);
    return () => {
      stopped = true;
      clearTimeout(first);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", ask);
    };
  }, []);
  if (!stale) return null;
  return (
    <div
      role="status"
      className="border-line bg-surface-raised fixed right-4 bottom-4 z-50 flex items-center gap-3 rounded-md border px-4 py-3 text-sm shadow-lg"
    >
      <span>New version.</span>
      <button
        type="button"
        className="bg-blue-soft rounded-full px-3 py-1 font-medium"
        onClick={() => window.location.reload()}
      >
        Press to refresh
      </button>
    </div>
  );
}
