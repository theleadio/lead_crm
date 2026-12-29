"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";

// A WhatsApp message WATI refused: said plainly, with one Try again. One press
// sends once (the server moves it failed -> queued before it sends).
export function NotSent({
  messageId,
  canResend,
}: {
  messageId: string;
  canResend: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const pressed = useRef(false);
  const [note, setNote] = useState<string | null>(null);

  async function tryAgain() {
    if (pressed.current) return;
    pressed.current = true;
    setBusy(true);
    setNote(null);
    try {
      const res = await fetch(`/api/inbox/messages/${messageId}/retry`, {
        method: "POST",
      });
      if (res.ok) {
        router.refresh();
        return;
      }
      const body = await res.json().catch(() => null);
      setNote(body?.error?.message ?? "Couldn't send it again.");
      // An unclear answer may have gone out: no second press.
      if (body?.error?.code === "unknown") return;
    } catch {
      setNote("Couldn't reach the CRM. Check your connection.");
      return;
    } finally {
      setBusy(false);
    }
    pressed.current = false;
  }

  return (
    <p role="alert" className="text-danger mt-1 text-xs">
      <strong>Not sent.</strong> The customer did not get this.{" "}
      {canResend && (
        <button
          type="button"
          disabled={busy}
          onClick={tryAgain}
          className="underline disabled:opacity-60"
        >
          {busy ? "Sending…" : "Try again"}
        </button>
      )}
      {note && <span className="block">{note}</span>}
    </p>
  );
}
