"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { createCoalescer } from "@/lib/inbox/refresh-coalescer";
import type { InboxRealtime } from "@/lib/realtime/inbox";

// Shows new WhatsApp messages without a page reload, with no timer. The server
// sends a signal when something changed (lib/realtime/inbox.ts, started by the
// WATI webhook, a CRM send or an assignment); this page holds one WebSocket to
// Supabase Realtime and, on a signal, loads the page's data once
// (router.refresh keeps client state, so a half-typed reply and the scroll
// position stay). A burst of messages is one reload (createCoalescer).
//
// Also loaded: when the tab comes back after a while, and when the connection
// comes back after a drop. A hidden tab never reloads; it catches up when
// shown. With no Realtime settings the page still loads on open, on focus and
// after a send; nothing here ever asks the server on a clock.
const AWAY_MS = 30_000;

export function InboxLive({ realtime }: { realtime: InboxRealtime | null }) {
  const router = useRouter();
  useEffect(() => {
    let stopped = false;
    let hiddenAt: number | null = document.hidden ? Date.now() : null;
    let missed = false; // a signal arrived while the tab was hidden
    const load = createCoalescer(() => router.refresh(), 1000);

    const onVisibility = () => {
      if (document.hidden) {
        hiddenAt = Date.now();
        return;
      }
      const away = hiddenAt === null ? 0 : Date.now() - hiddenAt;
      hiddenAt = null;
      if (missed || away >= AWAY_MS) {
        missed = false;
        load.signal();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    let cleanup: (() => void) | null = null;
    if (realtime) {
      void (async () => {
        try {
          const { createClient } = await import("@supabase/supabase-js");
          if (stopped) return;
          const client = createClient(realtime.url, realtime.key, {
            auth: { persistSession: false, autoRefreshToken: false },
          });
          let connectedBefore = false;
          const channel = client
            .channel(realtime.topic, {
              config: { private: false, broadcast: { self: false } },
            })
            .on("broadcast", { event: "changed" }, () => {
              if (document.hidden) missed = true;
              else load.signal();
            })
            .subscribe((status) => {
              if (status !== "SUBSCRIBED") return;
              // Back after a drop: what arrived meanwhile was missed.
              if (connectedBefore) load.signal();
              connectedBefore = true;
            });
          cleanup = () => {
            void client.removeChannel(channel);
          };
          if (stopped) cleanup();
        } catch {
          // No push: the page still loads on open, on focus and after a send.
        }
      })();
    }
    return () => {
      stopped = true;
      load.cancel();
      document.removeEventListener("visibilitychange", onVisibility);
      cleanup?.();
    };
  }, [router, realtime]);
  return null;
}
