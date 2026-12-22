"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { versionHeaders } from "@/lib/api/version-headers";
import {
  sameName,
  sortPasted,
  type PastedPerson,
} from "@/lib/deals/hrdc-paste";
import type { DealDetail } from "@/lib/deals/types";
import type { TransferTarget } from "@/lib/enrolments/types";
import { formatDateRange } from "@/lib/format/date";
import type { PersonDetail } from "@/lib/people/types";
import { patchRecord } from "./save-field";

const FIELDS = [
  ["fullName", "Full name"],
  ["icNumber", "IC or passport"],
  ["phone", "Phone"],
  ["email", "Email"],
] as const;

type Row = PastedPerson & {
  key: number;
  // Their record, once it is made or chosen: a retry doesn't make it again.
  personId: string | null;
  // Whoever already has this email or phone.
  existing: { id: string; fullName: string } | null;
  error: string | null;
  added: boolean;
};

const messageOf = async (res: Response, fallback: string): Promise<string> => {
  const e = (await res.json().catch(() => null))?.error;
  return (
    Object.values(e?.fields ?? {})[0]?.toString() ?? e?.message ?? fallback
  );
};

// Text pasted while creating a deal, carried to that deal's page. In memory
// only: IC numbers don't belong in the address bar or the browser's storage.
// With a class, the people are saved as soon as the page opens.
type Carried = {
  text: string;
  // Those attending: the PIC may have been left out.
  people: PastedPerson[];
  classId: string;
};
let carried: (Carried & { dealId: string }) | null = null;
export function carryPaste(dealId: string, paste: Carried) {
  carried = { dealId, ...paste };
}

const digits = (s: string | null) => (s ?? "").replace(/\D/g, "").slice(-8);

// The deal's contact is in the CRM already, so their row starts on that record.
const toRows = (people: PastedPerson[], deal: DealDetail): Row[] =>
  people.map((p, key) => {
    const { email, phone } = deal.contact;
    const isContact =
      (p.email && p.email.toLowerCase() === email?.toLowerCase()) ||
      (p.phone && digits(p.phone) === digits(phone));
    return {
      ...p,
      key,
      personId: isContact ? deal.person.id : null,
      existing: isContact
        ? { id: deal.person.id, fullName: deal.person.name }
        : null,
      error: null,
      added: false,
    };
  });

// Finance pastes the company's whole reply here. It is sorted in the browser,
// checked on screen, then saved through the same routes as adding each
// participant by hand.
export function PasteDetails({
  deal,
  onSaved,
}: {
  deal: DealDetail;
  onSaved: (message: string) => void;
}) {
  const [start] = useState<Carried>(() =>
    carried?.dealId === deal.id
      ? carried
      : { text: "", people: [], classId: "" },
  );
  const [text, setText] = useState(start.text);
  const [grantId, setGrantId] = useState(() => sortPasted(start.text).grantId);
  const [rows, setRows] = useState<Row[] | null>(() =>
    start.people.length ? toRows(start.people, deal) : null,
  );
  const box = useRef<HTMLDivElement>(null);
  const [classes, setClasses] = useState<TransferTarget[]>([]);
  const [classId, setClassId] = useState(start.classId);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const courseId = deal.course?.id;
  const waiting = rows?.filter((r) => !r.added) ?? [];
  const patchRow = (key: number, patch: Partial<Row>) =>
    setRows(
      (all) => all && all.map((r) => (r.key === key ? { ...r, ...patch } : r)),
    );

  useEffect(() => {
    if (!start.people.length) return;
    box.current?.scrollIntoView({ block: "center" });
    // Cleared first, so a second run of this effect can't save them twice.
    if (carried !== start || !start.classId) return;
    carried = null;
    void save();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on opening
  }, [start]);

  const hasPeople = Boolean(rows?.length);
  const dealClassId = deal.class?.id;
  useEffect(() => {
    if (!hasPeople || !courseId) return;
    let ignore = false;
    fetch(
      `/api/classes?when=upcoming&filter[courseId]=${encodeURIComponent(courseId)}&limit=100`,
    )
      .then(async (res) => {
        if (!res.ok) throw new Error();
        const found = (await res.json()).data as TransferTarget[];
        if (ignore) return;
        setClasses(found);
        // Kept if already picked; else the deal's class, or the only one.
        setClassId(
          (picked) =>
            picked ||
            (found.find((c) => c.id === dealClassId)?.id ??
              (found.length === 1 ? found[0].id : "")),
        );
      })
      .catch(() => {
        if (!ignore)
          setError("Couldn't load the classes. Cancel, then sort it again.");
      });
    return () => {
      ignore = true;
    };
  }, [hasPeople, courseId, dealClassId]);

  function sort() {
    const sorted = sortPasted(text);
    setError(null);
    if (!sorted.grantId && !sorted.people.length) {
      setError(
        "Nothing found. Check that the text has a Grant ID, or a name with an IC, phone or email.",
      );
      return;
    }
    setGrantId(sorted.grantId);
    // The PIC is not a participant, unless they are in the list as well.
    setRows(
      toRows(
        sorted.people.filter((p) => !p.pic),
        deal,
      ),
    );
  }

  function close() {
    carried = null;
    setText("");
    setRows(null);
    setGrantId("");
    setError(null);
  }

  // One person: their record, then their seat. Returns what stopped it.
  async function addRow(row: Row): Promise<Partial<Row>> {
    let personId = row.personId;
    if (!personId) {
      const res = await fetch("/api/people", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName: row.fullName,
          ...(row.icNumber && { icNumber: row.icNumber }),
          ...(row.phone && { phone: row.phone }),
          ...(row.email && { email: row.email }),
        }),
      });
      if (!res.ok) {
        const existing = (
          await res
            .clone()
            .json()
            .catch(() => null)
        )?.error?.existing;
        // The same name too: it is them, so nobody has to be asked.
        if (existing && sameName(existing.fullName, row.fullName))
          return addRow({ ...row, personId: existing.id, existing });
        return existing
          ? {
              existing,
              error: `${existing.fullName || "Someone"} already has this email or phone.`,
            }
          : { error: await messageOf(res, "Couldn't add this person.") };
      }
      personId = (await res.json()).id as string;
    } else if (row.existing && row.icNumber) {
      // Someone already in the CRM: only a missing IC number is filled in.
      const res = await fetch(`/api/people/${personId}`);
      if (!res.ok)
        return { error: await messageOf(res, "Couldn't open their record.") };
      const { person } = (await res.json()) as PersonDetail;
      if (!person.icNumber) {
        const r = await patchRecord(
          `/api/people/${personId}`,
          versionHeaders(person.version),
          { icNumber: row.icNumber },
        );
        if ("error" in r) return { error: r.error };
      } else if (
        person.icNumber.replace(/\W/g, "") !== row.icNumber.replace(/\W/g, "")
      )
        return {
          error:
            "Their record has a different IC number. Check which is right, then correct it here or on their page.",
        };
    }
    const res = await fetch("/api/enrolments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        personId,
        classId,
        dealId: deal.id,
        status: "payment_pending",
        payerType: "company",
      }),
    });
    return res.ok
      ? { personId, added: true, error: null }
      : { personId, error: await messageOf(res, "Couldn't add their seat.") };
  }

  async function save() {
    setSaving(true);
    setError(null);
    let saved = 0;
    let failed = 0;
    let grantSaved = false;
    try {
      const ref = grantId.trim();
      if (ref && ref !== deal.hrdcGrantRef) {
        const r = await patchRecord(
          `/api/deals/${deal.id}`,
          versionHeaders(deal.version),
          { hrdcGrantRef: ref },
        );
        if ("error" in r) {
          setError(r.error);
          return;
        }
        grantSaved = true;
      }
      // One at a time: two people can be fighting over the last seat.
      for (const row of waiting) {
        const patch = await addRow(row).catch(() => ({
          error: "Couldn't save — check your connection.",
        }));
        patchRow(row.key, patch);
        if ("added" in patch && patch.added) saved++;
        else failed++;
      }
    } catch {
      setError("Couldn't save — check your connection.");
      failed++;
    } finally {
      setSaving(false);
      if (saved || grantSaved)
        onSaved(
          [
            grantSaved && "Grant ID saved.",
            saved && `${saved} participant${saved === 1 ? "" : "s"} added.`,
            failed && `${failed} still to check.`,
          ]
            .filter(Boolean)
            .join(" "),
        );
    }
    if (!failed) close();
  }

  if (!rows)
    return (
      <div className="space-y-2">
        <label htmlFor="hrdc-paste" className="text-ink-muted text-xs">
          Paste the company&apos;s reply (names, IC, phone, email, Grant ID)
        </label>
        <textarea
          id="hrdc-paste"
          rows={4}
          maxLength={20000}
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="border-line-strong bg-surface-sunken text-ink focus-visible:outline-focus-ring w-full rounded-md border p-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2"
        />
        {error && (
          <p role="alert" className="text-danger text-sm">
            {error}
          </p>
        )}
        <Button
          type="button"
          variant="outline"
          disabled={!text.trim()}
          onClick={sort}
        >
          Sort details
        </Button>
      </div>
    );

  const needsClass = waiting.length > 0 && !classId;
  return (
    <div
      ref={box}
      className="border-line space-y-3 rounded-md border p-3 text-sm"
    >
      <p className="text-ink-muted text-xs">
        Check these against the reply.{" "}
        {!rows.some((r) => r.added) && "Nothing is saved yet."}
      </p>
      <details>
        <summary className="text-blue-ink cursor-pointer text-xs">
          Show the pasted text
        </summary>
        <p className="text-ink-muted mt-2 text-xs break-words whitespace-pre-wrap">
          {text}
        </p>
      </details>
      <label className="block">
        Grant ID (optional)
        <Input value={grantId} onChange={(e) => setGrantId(e.target.value)} />
      </label>
      {rows.map((row, i) => (
        <fieldset
          key={row.key}
          disabled={row.added || saving}
          className="border-line space-y-2 border-t pt-3"
        >
          <div className="flex items-center justify-between">
            <span className="font-medium">
              Person {i + 1}
              {row.added && <span className="text-success"> added</span>}
            </span>
            {!row.added && (
              <button
                type="button"
                aria-label={`Remove person ${i + 1}`}
                title="Remove"
                className="text-ink-muted hover:text-ink"
                onClick={() => setRows(rows.filter((r) => r.key !== row.key))}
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
                  onChange={(e) =>
                    patchRow(row.key, {
                      [field]: e.target.value,
                      error: null,
                      // Other contact details may be someone else's.
                      ...((field === "phone" || field === "email") && {
                        existing: null,
                        personId: row.existing ? null : row.personId,
                      }),
                    })
                  }
                />
              </label>
            ))}
          </div>
          {row.error && (
            <p role="alert" className="text-danger">
              {row.error}
            </p>
          )}
          {row.existing && !row.added && (
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={row.personId === row.existing.id}
                onChange={(e) =>
                  patchRow(row.key, {
                    personId: e.target.checked ? row.existing!.id : null,
                    error: null,
                  })
                }
              />
              Use {row.existing.fullName || "the existing person"}
            </label>
          )}
        </fieldset>
      ))}
      {waiting.length > 0 &&
        (classes.length ? (
          <label className="block">
            Class
            <select
              value={classId}
              onChange={(e) => setClassId(e.target.value)}
              className="border-line-strong bg-surface-sunken text-ink mt-1 h-9 w-full rounded-sm border px-3 text-sm"
            >
              <option value="">Pick a class</option>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code}, {formatDateRange(c.startDate, c.endDate)} (
                  {c.seatsAvailable} seats left)
                </option>
              ))}
            </select>
          </label>
        ) : (
          <p className="text-warning">
            {courseId
              ? "This course has no upcoming class, so nobody can be added yet. Remove the people to save only the Grant ID."
              : "This deal has no course yet. Press Edit to set it, then choose the class here."}
          </p>
        ))}
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          disabled={
            saving || needsClass || (!waiting.length && !grantId.trim())
          }
          onClick={save}
        >
          {saving ? "Saving…" : "Save all"}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={saving}
          onClick={close}
        >
          Cancel
        </Button>
      </div>
    </div>
  );
}
