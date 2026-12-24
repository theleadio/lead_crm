"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";

// One PDF on a record: open it, add it or replace it. `endpoint` answers PUT
// (start), POST (check and save) and GET (open), see lib/uploads/pdf-routes.
export function PdfUpload({
  label,
  endpoint,
  hasFile,
  canWrite,
  onSaved,
}: {
  label: string;
  endpoint: string;
  hasFile: boolean;
  canWrite: boolean;
  onSaved: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function upload(file: File) {
    setBusy(true);
    setError(null);
    const failed = async (res: Response) =>
      setError(
        (await res.json().catch(() => null))?.error?.message ??
          "The file didn't upload. Try again.",
      );
    try {
      const start = await fetch(endpoint, { method: "PUT" });
      if (!start.ok) return await failed(start);
      const { uploadUrl, key } = await start.json();
      const stored = await fetch(uploadUrl, {
        method: "PUT",
        headers: file.type ? { "Content-Type": file.type } : undefined,
        body: file,
      });
      if (!stored.ok) {
        setError("The file didn't upload. Try again.");
        return;
      }
      const saved = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key, name: file.name.slice(-200) }),
      });
      if (!saved.ok) return await failed(saved);
      onSaved();
    } catch {
      setError("Couldn't upload — check your connection.");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  return (
    <div className="space-y-1 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <span>{label}</span>
        {hasFile ? (
          <a
            href={endpoint}
            target="_blank"
            rel="noreferrer"
            className="text-blue-ink underline"
          >
            View
          </a>
        ) : (
          <span className="text-warning">Not uploaded</span>
        )}
        {canWrite && (
          <Button
            type="button"
            variant="outline"
            className="ml-auto"
            disabled={busy}
            onClick={() => input.current?.click()}
          >
            {busy ? "Uploading…" : hasFile ? "Replace PDF" : "Upload PDF"}
          </Button>
        )}
        <input
          ref={input}
          type="file"
          accept="application/pdf"
          aria-label={`${label} PDF`}
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void upload(file);
          }}
        />
      </div>
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
