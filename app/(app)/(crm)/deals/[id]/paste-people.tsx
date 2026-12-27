"use client";

import { X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { versionHeaders } from "@/lib/api/version-headers";
import {
  type PastedPerson,
  editRow,
  personChange,
  sameName,
} from "@/lib/deals/hrdc-paste";
import type {
  ListResponse,
  PersonDetail,
  PersonListItem,
} from "@/lib/people/types";
import { SamePerson } from "./same-person";
import { messageOf, patchRecord, takenBy, type Taken } from "./save-field";

// People found in a pasted text: one box each to check, then their record. Used
// by an HRDC deal and by "Add several people" on a class.

const FIELDS = [
  ["fullName", "Full name"],
  ["icNumber", "IC or passport"],
  ["phone", "Phone"],
  ["email", "Email"],
] as const;

export type PasteRow = PastedPerson & {
  jobTitle?: string;
  key: number;
  // Their record, once it is made or chosen: a retry doesn't make it again.
  personId: string | null;
  // This row added them, so a retry must not add them again.
  created?: boolean;
  // Whoever already has this email or phone.
  existing: { id: string; fullName: string } | null;
  // Staff said it isn't that person: added as new, without what they share.
  notThem?: string;
  // Details that are somebody else's, left out.
  without?: ("email" | "phone")[];
  // Found before saving: this phone is a bare WhatsApp contact (this is its
  // nickname). "Same person" is chosen for them; staff can switch it.
  joined?: string;
  // Something in the pasted text could not be used (a name with digits, a bad
  // email): kept in the list and marked until staff touch the row.
  fix?: string;
  // They were sent and no answer came: they may be saved already.
  unsure?: boolean;
  error: string | null;
  added: boolean;
};

const NO_ANSWER =
  "No answer from the CRM. Check your connection, then press Save again.";

// Somebody else has this detail: said once, then saved without it.
const leftOut = (row: PasteRow, { field, name }: Taken): Partial<PasteRow> => ({
  without: [...(row.without ?? []), field],
  error: `This ${field === "phone" ? "phone number" : "email"} already belongs to ${name}, so it will be left out. Press Save all to go on.`,
});

export const choiceOf = (row: PasteRow): "same" | "new" | null =>
  row.existing && row.personId === row.existing.id
    ? "same"
    : row.existing && row.notThem === row.existing.id
      ? "new"
      : null;

// One person's record, made or brought up to date. Returns it, or what
// stopped it. `unseen`: saved before anybody has looked at it.
export async function savePerson(
  row: PasteRow,
  unseen = false,
  // For somebody new; an existing person keeps theirs.
  preferredLanguage?: "en" | "zh",
): Promise<
  { personId: string; created?: boolean } | { stop: Partial<PasteRow> }
> {
  if (!row.personId) {
    // An email or phone finds them again by itself; a name alone doesn't.
    if (row.unsure) {
      const res = await fetch(
        `/api/people?q=${encodeURIComponent(row.fullName.trim())}&sort=-created&limit=20`,
      );
      if (!res.ok) return { stop: { error: NO_ANSWER } };
      const { data } = (await res.json()) as ListResponse<PersonListItem>;
      const saved = data.find(
        (p) => p.id !== row.notThem && sameName(p.fullName, row.fullName),
      );
      if (saved)
        return {
          stop: {
            existing: { id: saved.id, fullName: saved.fullName },
            unsure: false,
            error: null,
          },
        };
    }
    const res = await fetch("/api/people", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fullName: row.fullName,
        ...(row.icNumber && { icNumber: row.icNumber }),
        ...(row.phone &&
          !row.without?.includes("phone") && { phone: row.phone }),
        ...(row.email &&
          !row.without?.includes("email") && { email: row.email }),
        ...(row.jobTitle && { jobTitle: row.jobTitle }),
        ...(preferredLanguage && { preferredLanguage }),
      }),
    }).catch(() => null);
    if (!res || res.status >= 500)
      return { stop: { unsure: true, error: NO_ANSWER } };
    if (!res.ok) {
      const e = (
        await res
          .clone()
          .json()
          .catch(() => null)
      )?.error;
      const existing = e?.existing;
      // Already said to be another person: they share this detail too.
      if (existing && existing.id === row.notThem)
        return { stop: leftOut(row, takenBy(e)) };
      return {
        stop: existing
          ? { existing, error: null }
          : { error: await messageOf(res, "Couldn't add this person.") },
      };
    }
    return { personId: (await res.json()).id as string, created: true };
  }
  // Someone already in the CRM: these details are newer than theirs.
  const res = await fetch(`/api/people/${row.personId}`);
  if (!res.ok)
    return {
      stop: { error: await messageOf(res, "Couldn't open their record.") },
    };
  const { person } = (await res.json()) as PersonDetail;
  const change = personChange(row, person, unseen);
  if ("error" in change) return { stop: change };
  if (Object.keys(change.patch).length) {
    const r = await patchRecord(
      `/api/people/${row.personId}`,
      versionHeaders(person.version),
      change.patch,
    );
    if ("error" in r)
      return { stop: r.taken ? leftOut(row, r.taken) : { error: r.error } };
  }
  return { personId: row.personId, created: row.created };
}

export function PersonFields({
  row,
  number,
  saving,
  locked = false,
  onChange,
  onRemove,
}: {
  row: PasteRow;
  number: number;
  saving: boolean;
  // Something is saved for this person: who they are can't change any more.
  locked?: boolean;
  onChange: (patch: Partial<PasteRow>) => void;
  onRemove: () => void;
}) {
  return (
    <fieldset
      disabled={row.added || saving || locked}
      className="border-line space-y-2 border-t pt-3"
    >
      <div className="flex items-center justify-between">
        <span className="font-medium">
          Person {number}
          {row.jobTitle && (
            <span className="text-ink-muted font-normal">
              {" "}
              · {row.jobTitle}
            </span>
          )}
          {row.added && <span className="text-success"> added</span>}
          {!row.added && row.error && (
            <span className="text-danger"> · not saved yet</span>
          )}
        </span>
        {!row.added && !locked && (
          <button
            type="button"
            aria-label={`Remove person ${number}`}
            title="Remove"
            className="text-ink-muted hover:text-ink"
            onClick={onRemove}
          >
            <X className="size-4" aria-hidden />
          </button>
        )}
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {FIELDS.map(([field, label]) => (
          <label key={field} className="text-ink-muted text-xs">
            {label}
            <Input
              className="text-ink"
              value={row[field]}
              placeholder="Not found"
              onChange={(e) => onChange(editRow(row, field, e.target.value))}
            />
          </label>
        ))}
      </div>
      {row.fix && (
        <p role="alert" className="text-danger text-xs">
          {row.fix}
        </p>
      )}
      {row.joined && (
        <p className="text-ink-muted text-xs">
          This phone is already in the CRM as a WhatsApp contact
          {row.joined ? ` (“${row.joined}”)` : ""}, with nothing else on it, so
          “Same person” is chosen below. Their name here replaces the nickname
          (kept as preferred name) and the chat stays linked. Choose “Different
          person” if the phone is shared.
        </p>
      )}
      {row.error && (
        <p role="alert" className="text-danger">
          {row.error}
        </p>
      )}
      {row.existing && !row.added && !row.created && (
        <SamePerson
          key={row.existing.id}
          row={row}
          existing={row.existing}
          choice={choiceOf(row)}
          onSame={() =>
            onChange({
              personId: row.existing!.id,
              notThem: undefined,
              without: undefined,
              error: null,
            })
          }
          onNew={(shared) =>
            onChange({
              personId: null,
              joined: undefined,
              notThem: row.existing!.id,
              without: [...(row.without ?? []), ...shared],
              error: null,
            })
          }
        />
      )}
    </fieldset>
  );
}
