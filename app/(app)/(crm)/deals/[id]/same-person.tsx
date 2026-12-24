"use client";

import { useEffect, useState } from "react";
import { comparePerson, type PastedPerson } from "@/lib/deals/hrdc-paste";
import type { PersonDetail } from "@/lib/people/types";

const MARK = {
  same: ["✓ Same", "text-success"],
  different: ["✗ Different", "text-danger"],
  unknown: ["Can't compare", "text-ink-muted"],
} as const;

// Someone in the CRM already has this row's email or phone. Shows their record
// against the row, and staff say whether it is the same person.
export function SamePerson({
  row,
  existing,
  updates,
  choice,
  onSame,
  onNew,
}: {
  row: PastedPerson;
  existing: { id: string; fullName: string };
  // Choosing them replaces their details with the row's.
  updates: boolean;
  choice: "same" | "new" | null;
  onSame: () => void;
  // The details they share, which the new person is added without.
  onNew: (shared: ("email" | "phone")[]) => void;
}) {
  const [person, setPerson] = useState<PersonDetail["person"] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let ignore = false;
    fetch(`/api/people/${existing.id}`)
      .then(async (res) => {
        if (!res.ok) throw new Error();
        const detail = (await res.json()) as PersonDetail;
        if (!ignore) setPerson(detail.person);
      })
      .catch(() => {
        if (!ignore) setFailed(true);
      });
    return () => {
      ignore = true;
    };
  }, [existing.id]);

  const name = existing.fullName || "the existing person";
  const c = person && comparePerson(row, person);
  const shared = (["email", "phone"] as const).filter((k) => c?.[k] === "same");
  return (
    <div className="border-warning space-y-2 rounded-md border p-3">
      <p className="font-medium">
        Is this {name}, who is already in the CRM?{" "}
        <a
          href={`/people/${existing.id}`}
          target="_blank"
          rel="noreferrer"
          className="text-blue-ink text-xs font-normal underline"
        >
          Open their record
        </a>
      </p>
      {!person && (
        <p className="text-ink-muted text-xs">
          {failed
            ? "Couldn't load their record. Open it to compare."
            : "Loading their record…"}
        </p>
      )}
      {person && c && (
        <>
          <dl className="grid grid-cols-[auto_1fr_auto] gap-x-3 gap-y-1 text-xs">
            {(
              [
                ["Name", person.fullName, null],
                ["Email", person.email, c.email],
                ["Phone", person.phone, c.phone],
                // Same or not is enough: the number itself is on their record.
                [
                  "IC or passport",
                  person.icNumber ? "On their record" : null,
                  c.icNumber,
                ],
                ["Company", person.companyName, null],
              ] as const
            ).map(([label, value, same]) => (
              <div key={label} className="col-span-3 grid grid-cols-subgrid">
                <dt className="text-ink-muted">{label}</dt>
                <dd className="min-w-0 break-words">{value || "—"}</dd>
                <dd className={same ? MARK[same][1] : undefined}>
                  {same && MARK[same][0]}
                </dd>
              </div>
            ))}
          </dl>
          <p>{c.advice}</p>
        </>
      )}
      <div role="radiogroup" aria-label={`Is this ${name}?`}>
        <label className="flex items-center gap-2 py-1">
          <input type="radio" checked={choice === "same"} onChange={onSame} />
          {updates
            ? `Same person: update ${name} with these details`
            : `Same person: use ${name}`}
        </label>
        <label className="flex items-center gap-2 py-1">
          <input
            type="radio"
            checked={choice === "new"}
            disabled={!person}
            onChange={() => onNew(shared)}
          />
          Different person: add as new
          {shared.length > 0 && `, without the shared ${shared.join(" and ")}`}
        </label>
      </div>
      {!choice && (
        <p className="text-warning text-xs">Choose one before you save.</p>
      )}
    </div>
  );
}
