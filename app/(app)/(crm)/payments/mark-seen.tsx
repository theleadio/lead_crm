"use client";

import { useEffect } from "react";
import { markPaymentsSeen } from "./actions";

// Records this visit once the page is really shown (not on a prefetch), so
// the payments listed as new now are not new next time.
export function MarkSeen({ at }: { at: string }) {
  useEffect(() => {
    markPaymentsSeen(at).catch(() => {});
  }, [at]);
  return null;
}
