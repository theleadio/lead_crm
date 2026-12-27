"use client";

import { useEffect, useState } from "react";
import { newerBuild } from "@/lib/build-check";

// A tab left open across an update keeps running the old page until it is
// reloaded. When the tab comes back into view (no timer: nothing asks the
// server while it sits there) this asks which build is live; if it is not the
// one this tab was loaded from, a small note offers a refresh. At most one ask
// a minute. Nothing reloads by itself, so a half-typed reply is never lost. No
// note on a local run (no build id).
const MIN_GAP_MS = 60 * 1000;
const MINE = process.env.NEXT_PUBLIC_BUILD_ID ?? "";

export function NewVersion() {
  const [stale, setStale] = useState(false);
  useEffect(() => {
    if (!MINE) return;
    let stopped = false;
    let last = 0;
    const ask = async () => {
      if (stopped || document.visibilityState !== "visible") return;
      if (Date.now() - last < MIN_GAP_MS) return;
      last = Date.now();
      try {
        const res = await fetch("/api/version", { cache: "no-store" });
        if (!res.ok) return;
        const { build } = (await res.json()) as { build: string };
        if (!stopped && newerBuild(MINE, build)) setStale(true);
      } catch {
        // Offline or a blip: asked again next time.
      }
    };
    document.addEventListener("visibilitychange", ask);
    return () => {
      stopped = true;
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
