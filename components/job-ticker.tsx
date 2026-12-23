"use client";

import { useEffect } from "react";

// Every few minutes, while this tab is in view, asks the server to start the
// background jobs if they are overdue (POST /api/jobs/tick). The time of the
// last ask is shared between tabs, so ten open tabs still ask about once per
// interval. Silent: a failed ask is tried again next time.
const EVERY_MS = 5 * 60 * 1000;
const KEY = "crm-job-tick";

export function JobTicker() {
  useEffect(() => {
    const ask = () => {
      if (document.visibilityState !== "visible") return;
      try {
        const last = Number(localStorage.getItem(KEY) ?? 0);
        if (Date.now() - last < EVERY_MS - 15_000) return;
        localStorage.setItem(KEY, String(Date.now()));
      } catch {
        // No storage: ask anyway.
      }
      fetch("/api/jobs/tick", { method: "POST" }).catch(() => {});
    };
    const first = setTimeout(ask, 20_000);
    const timer = setInterval(ask, EVERY_MS);
    document.addEventListener("visibilitychange", ask);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", ask);
    };
  }, []);
  return null;
}
