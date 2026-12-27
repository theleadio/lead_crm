"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";

// Help-form messages can't be answered inside the CRM yet. This opens the
// staff member's own email app with the customer's address and the ticket
// number filled in, and lets them note that it was answered.
export function EmailReply({
  email,
  ticketNumber,
  enquiryId,
}: {
  email: string | null;
  ticketNumber: string | null;
  // The enquiry the note goes on; null when there is none yet.
  enquiryId: string | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!email)
    return (
      <p className="text-ink-muted text-xs">
        This person left no email address: reply by phone.
      </p>
    );
  const subject = ticketNumber
    ? `Re: your enquiry ${ticketNumber}`
    : "Re: your enquiry";
  const href = `mailto:${email}?subject=${encodeURIComponent(subject)}`;

  async function note() {
    if (!enquiryId || busy) return;
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/enquiries/${enquiryId}/notes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ note: "Answered by email." }),
    }).catch(() => null);
    setBusy(false);
    if (!res?.ok) {
      setError("Couldn't save the note. Try again.");
      return;
    }
    setDone(true);
    router.refresh();
  }

  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <a
        href={href}
        className="border-line-strong hover:bg-surface-muted rounded-md border px-3 py-1.5"
      >
        Reply by email
      </a>
      {enquiryId ? (
        <Button variant="outline" disabled={busy || done} onClick={note}>
          {done ? "Noted: answered by email" : "I answered by email"}
        </Button>
      ) : (
        <span className="text-ink-muted text-xs">
          Make an enquiry first to note that it was answered.
        </span>
      )}
      {error && (
        <span role="alert" className="text-danger text-xs">
          {error}
        </span>
      )}
    </div>
  );
}
