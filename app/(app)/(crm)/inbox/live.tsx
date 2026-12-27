"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { nextDelay, POLL_MS, shouldRefresh } from "@/lib/inbox/live-poll";

// Shows new WhatsApp messages without a page reload. One small request at a
// time (the next is scheduled only after the last answered), none while the
// tab is hidden, slower after errors. router.refresh() re-reads the server
// data and keeps client state, so a half-typed reply and the scroll position
// stay as they are.
export function InboxLive() {
  const router = useRouter();
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let seen: string | null = null;
    let delay = POLL_MS;
    let inFlight = false;

    const schedule = () => {
      if (stopped) return;
      timer = setTimeout(tick, delay);
    };
    const tick = async () => {
      if (stopped) return;
      if (document.hidden || inFlight) return; // resumes on visibilitychange
      inFlight = true;
      let ok = false;
      try {
        const res = await fetch("/api/inbox/pulse", { cache: "no-store" });
        if (res.ok) {
          const { stamp } = (await res.json()) as { stamp: string };
          ok = true;
          if (shouldRefresh(seen, stamp)) router.refresh();
          seen = stamp;
        }
      } catch {
        ok = false;
      }
      inFlight = false;
      delay = nextDelay(ok, delay);
      schedule();
    };
    const onVisible = () => {
      if (stopped || document.hidden) return;
      clearTimeout(timer);
      void tick();
    };
    document.addEventListener("visibilitychange", onVisible);
    void tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [router]);
  return null;
}
