"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

// Adds the slip to a manual payment that was saved with "No proof". Same three
// steps as recording: signed upload URL, PUT into the private bucket, then the
// payment is told the key. The server checks the stored bytes again.
const ACCEPT = "image/png,image/jpeg,image/webp,application/pdf";

export function AddProof({
  paymentId,
  enrolmentId,
}: {
  paymentId: string;
  enrolmentId: string;
}) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function upload(file: File) {
    setBusy(true);
    setError(null);
    try {
      const signed = await fetch("/api/uploads/sign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enrolmentId }),
      });
      if (!signed.ok) throw new Error("Couldn't start the upload.");
      const { uploadUrl, key } = (await signed.json()) as {
        uploadUrl: string;
        key: string;
      };
      const put = await fetch(uploadUrl, {
        method: "PUT",
        headers: file.type ? { "Content-Type": file.type } : undefined,
        body: file,
      });
      if (!put.ok) throw new Error("The proof didn't upload.");
      const res = await fetch(`/api/payments/${paymentId}/proof`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ proofKey: key }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        throw new Error(body?.error?.message ?? "Couldn't add the proof.");
      }
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't add the proof.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <span>
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void upload(f);
        }}
      />
      <button
        type="button"
        disabled={busy}
        onClick={() => input.current?.click()}
        className="text-blue-ink text-xs hover:underline"
      >
        {busy ? "Adding…" : "Add proof"}
      </button>
      {error && (
        <span role="alert" className="text-danger block text-xs">
          {error}
        </span>
      )}
    </span>
  );
}
