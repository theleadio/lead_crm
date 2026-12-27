"use client";

import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";
import type { ListResponse, PersonListItem } from "@/lib/people/types";

// Search people and pick one, inside a dialog. Mount it while nobody is
// picked; the caller shows the pick and how to change it.
export function PersonSearch({
  onPick,
  emptyText = "Nobody found. Add the person on the People screen first.",
  onAddNew,
}: {
  onPick: (person: PersonListItem) => void;
  emptyText?: string;
  // Where the caller can add the person on the spot: shown instead of
  // emptyText when something was typed. Gets what was typed.
  onAddNew?: (typed: string) => void;
}) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<PersonListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  // §9.1: 300ms debounce, the same as the people list search.
  useEffect(() => {
    let ignore = false;
    const t = setTimeout(() => {
      const params = new URLSearchParams({ limit: "8" });
      if (q.trim()) params.set("q", q.trim());
      fetch(`/api/people?${params}`)
        .then(async (res) => {
          const body = await res.json();
          if (!res.ok) throw new Error(body.error?.message);
          if (ignore) return;
          setResults((body as ListResponse<PersonListItem>).data);
          setError(null);
        })
        .catch((err: Error) => {
          if (!ignore) setError(err.message || "Couldn't search people.");
        });
    }, 300);
    return () => {
      ignore = true;
      clearTimeout(t);
    };
  }, [q]);

  return (
    <>
      <Input
        aria-label="Search people by name, email or phone"
        placeholder="Search people…"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      {error && (
        <p role="alert" className="text-danger text-sm">
          {error}
        </p>
      )}
      <div className="max-h-48 space-y-1 overflow-y-auto">
        {results?.length === 0 &&
          (onAddNew && q.trim() ? (
            <p className="text-ink-muted text-sm">
              Nobody found.{" "}
              <button
                type="button"
                className="text-blue-ink underline"
                onClick={() => onAddNew(q.trim())}
              >
                Add them as a new person
              </button>
            </p>
          ) : (
            <p className="text-ink-muted text-sm">{emptyText}</p>
          ))}
        {results?.map((r) => (
          <button
            key={r.id}
            type="button"
            className="hover:bg-surface-sunken w-full rounded-sm p-2 text-left text-sm"
            onClick={() => onPick(r)}
          >
            <span className="font-semibold">{r.fullName}</span>
            <span className="text-ink-muted"> {r.email ?? r.phone}</span>
          </button>
        ))}
      </div>
    </>
  );
}
