"use client";

import { useState } from "react";

// Tick-boxes for the campaign audience, with a search box. Boxes that the
// search hides stay in the form (hidden, not removed), so Save still sends
// every ticked tag.
export function TagPicker({
  tags,
  selected,
}: {
  tags: { id: string; name: string }[];
  selected: string[];
}) {
  const [find, setFind] = useState("");
  const needle = find.trim().toLowerCase();
  return (
    <>
      <input
        type="search"
        value={find}
        onChange={(e) => setFind(e.target.value)}
        placeholder="Search tags"
        aria-label="Search tags"
        className="border-line-strong bg-surface-sunken text-ink mt-1 h-8 w-full rounded-sm border px-2.5 text-sm"
      />
      <div className="border-line mt-1 grid max-h-48 grid-cols-2 gap-1 overflow-y-auto rounded-lg border p-2">
        {tags.map((t) => (
          <label
            key={t.id}
            className="flex items-center gap-2"
            hidden={!!needle && !t.name.toLowerCase().includes(needle)}
          >
            <input
              type="checkbox"
              name="tagIds"
              value={t.id}
              defaultChecked={selected.includes(t.id)}
            />
            {t.name}
          </label>
        ))}
      </div>
    </>
  );
}
