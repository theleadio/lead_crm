"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { versionHeaders } from "@/lib/api/version-headers";
import {
  contactMatch,
  newerDetails,
  sameName,
  sortPasted,
  type PastedPerson,
} from "@/lib/deals/hrdc-paste";
import type { CompanyListItem } from "@/lib/companies/types";
import type { DealDetail } from "@/lib/deals/types";
import type { TransferTarget } from "@/lib/enrolments/types";
import { formatDateRange } from "@/lib/format/date";
import type { ListResponse, PersonDetail } from "@/lib/people/types";
import { SamePerson } from "./same-person";
import { patchRecord } from "./save-field";

const FIELDS = [
  ["fullName", "Full name"],
  ["icNumber", "IC or passport"],
  ["phone", "Phone"],
  ["email", "Email"],
] as const;

type Row = PastedPerson & {
  jobTitle?: string;
  // Their place in the website form's list, to take them off it once saved.
  requestKey?: string;
  key: number;
  // Their record, once it is made or chosen: a retry doesn't make it again.
  personId: string | null;
  // Whoever already has this email or phone.
  existing: { id: string; fullName: string } | null;
  // Staff said it isn't that person: added as new, without what they share.
  notThem?: string;
  without?: ("email" | "phone")[];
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
const clearCarried = () => {
  carried = null;
};

const choiceOf = (row: Row): "same" | "new" | null =>
  row.existing && row.personId === row.existing.id
    ? "same"
    : row.existing && row.notThem === row.existing.id
      ? "new"
      : null;

// The deal's contact is in the CRM already, so their row starts on that record.
const toRows = (
  people: (PastedPerson & Pick<Row, "jobTitle" | "requestKey">)[],
  deal: DealDetail,
): Row[] =>
  people.map((p, key) => {
    const { id, name } = deal.person;
    const match = contactMatch(p, { name, ...deal.contact });
    return {
      ...p,
      key,
      personId: match === "same" ? id : null,
      existing: match && { id, fullName: name },
      error: null,
      added: false,
    };
  });

const formRows = (deal: DealDetail): Row[] | null =>
  deal.hrdc.request &&
  toRows(
    deal.hrdc.request.people.map(({ key, designation, ...p }) => ({
      ...p,
      jobTitle: designation,
      requestKey: key,
    })),
    deal,
  );

// Finance pastes the company's whole reply here, or finds what the company
// filled in on the website already listed. It is sorted in the browser,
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
    start.people.length ? toRows(start.people, deal) : formRows(deal),
  );
  // The website form being checked, as it was when it was opened.
  const [form, setForm] = useState(
    start.people.length ? null : deal.hrdc.request,
  );
  const newCompany = !deal.company && form?.companyName;
  // Companies already here by that name; "" adds it as new.
  const [companies, setCompanies] = useState<CompanyListItem[]>([]);
  const [companyId, setCompanyId] = useState("");
  // The name looked up: until then "Add new" could make a duplicate.
  const [companyChecked, setCompanyChecked] = useState("");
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
    if (!newCompany) return;
    let ignore = false;
    fetch(
      `/api/companies?filter[similarTo]=${encodeURIComponent(newCompany)}&limit=10`,
    )
      .then(async (res) => {
        if (!res.ok) throw new Error();
        const { data } = (await res.json()) as ListResponse<CompanyListItem>;
        if (ignore) return;
        setCompanies(data);
        setCompanyChecked(newCompany);
        setCompanyId((picked) => picked || (data[0]?.id ?? ""));
      })
      .catch(() => {
        if (!ignore)
          setError(
            "Couldn't check the company list. Cancel, then open it again.",
          );
      });
    return () => {
      ignore = true;
    };
  }, [newCompany]);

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
        // The deal's class, else what is already picked, or the only one.
        setClassId(
          (picked) =>
            found.find((c) => c.id === dealClassId)?.id ??
            found.find((c) => c.id === picked)?.id ??
            (found.length === 1 ? found[0].id : ""),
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
    setForm(null);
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
    clearCarried();
    setText("");
    setRows(null);
    setForm(null);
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
          ...(row.phone &&
            !row.without?.includes("phone") && { phone: row.phone }),
          ...(row.email &&
            !row.without?.includes("email") && { email: row.email }),
          ...(row.jobTitle && { jobTitle: row.jobTitle }),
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
          ? { existing, error: null }
          : { error: await messageOf(res, "Couldn't add this person.") };
      }
      personId = (await res.json()).id as string;
    } else if (row.icNumber || row.requestKey) {
      // Someone already in the CRM: the website form's details replace theirs;
      // from a pasted reply only a missing IC number is filled in.
      const res = await fetch(`/api/people/${personId}`);
      if (!res.ok)
        return { error: await messageOf(res, "Couldn't open their record.") };
      const { person } = (await res.json()) as PersonDetail;
      if (
        row.icNumber &&
        person.icNumber &&
        person.icNumber.replace(/\W/g, "") !== row.icNumber.replace(/\W/g, "")
      )
        return {
          error:
            "Their record has a different IC number. Check which is right, then correct it here or on their page.",
        };
      const patch = row.requestKey
        ? newerDetails(row, person)
        : person.icNumber
          ? {}
          : { icNumber: row.icNumber };
      if (Object.keys(patch).length) {
        const r = await patchRecord(
          `/api/people/${personId}`,
          versionHeaders(person.version),
          patch,
        );
        if ("error" in r) return { error: r.error };
      }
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
    }).catch(() => null);
    // No answer: their record is kept, so a retry doesn't add them twice.
    if (!res)
      return { personId, error: "Couldn't save — check your connection." };
    return res.ok
      ? { personId, added: true, error: null }
      : { personId, error: await messageOf(res, "Couldn't add their seat.") };
  }

  async function addCompany(): Promise<string> {
    const res = await fetch("/api/companies", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        legalName: form!.companyName,
        ...(form!.companyAddress && { billingAddress: form!.companyAddress }),
      }),
    });
    if (!res.ok)
      throw new Error(await messageOf(res, "Couldn't add this company."));
    const { id } = await res.json();
    // Kept, so a retry doesn't add it twice.
    setCompanies((all) => [
      ...all,
      { id, legalName: form!.companyName } as CompanyListItem,
    ]);
    setCompanyId(id);
    return id;
  }

  async function save() {
    setSaving(true);
    setError(null);
    let saved = 0;
    let failed = 0;
    let grantSaved = false;
    let companySaved = false;
    let settled = false;
    const done: string[] = [];
    try {
      const ref = grantId.trim();
      const newRef = ref && ref !== deal.hrdcGrantRef;
      const company = newCompany && (companyId || (await addCompany()));
      if (newRef || company) {
        const r = await patchRecord(
          `/api/deals/${deal.id}`,
          versionHeaders(deal.version),
          {
            ...(newRef && { hrdcGrantRef: ref }),
            ...(company && { companyId: company }),
          },
        );
        if ("error" in r) {
          setError(r.error);
          return;
        }
        grantSaved = Boolean(newRef);
        companySaved = Boolean(company);
      }
      // One at a time: two people can be fighting over the last seat.
      for (const row of waiting) {
        const patch = await addRow(row).catch(() => ({
          error: "Couldn't save — check your connection.",
        }));
        patchRow(row.key, patch);
        if ("added" in patch && patch.added) {
          saved++;
          if (row.requestKey) done.push(row.requestKey);
        } else failed++;
      }
      if (form) {
        // With nobody left to check, those removed here are finished too.
        const res = await fetch(`/api/deals/${deal.id}/hrdc-request`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            done: failed ? done : form.people.map((p) => p.key),
          }),
        });
        if (!res.ok) throw new Error(await messageOf(res, "Couldn't save."));
        settled = true;
      }
    } catch (e) {
      setError(
        e instanceof Error && !(e instanceof TypeError)
          ? e.message
          : "Couldn't save — check your connection.",
      );
      failed++;
    } finally {
      setSaving(false);
      if (saved || grantSaved || companySaved || settled)
        onSaved(
          [
            companySaved && "Company saved.",
            grantSaved && "Grant ID saved.",
            saved && `${saved} participant${saved === 1 ? "" : "s"} added.`,
            failed && `${failed} still to check.`,
          ]
            .filter(Boolean)
            .join(" ") || "Saved.",
        );
    }
    if (!failed) close();
  }

  useEffect(() => {
    if (carried !== start) return;
    box.current?.scrollIntoView({ block: "center" });
    // Cleared first, so a second run of this effect can't save them twice.
    if (!start.classId) return;
    clearCarried();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- saves what New deal carried here
    void save();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on opening
  }, [start]);

  if (!rows)
    return (
      <div className="space-y-2">
        {deal.hrdc.request && (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setForm(deal.hrdc.request);
              setRows(formRows(deal));
            }}
          >
            Check the details from the website form
          </Button>
        )}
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
        {form
          ? "The company filled this in on the website. Check it, remove anyone who should not be added, then press Save all."
          : "Check these against the reply."}{" "}
        {!rows.some((r) => r.added) && "Nothing is saved yet."}
      </p>
      {newCompany && (
        <label className="block">
          Company
          <select
            value={companyId}
            disabled={saving}
            onChange={(e) => setCompanyId(e.target.value)}
            className="border-line-strong bg-surface-sunken text-ink mt-1 h-9 w-full rounded-sm border px-3 text-sm"
          >
            <option value="">Add new: {newCompany}</option>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.legalName}
              </option>
            ))}
          </select>
        </label>
      )}
      {form?.companyAddress && (
        <p>
          <span className="text-ink-muted block text-xs">
            Company address (saved only when the company is added new)
          </span>
          {form.companyAddress}
        </p>
      )}
      {!form && (
        <details>
          <summary className="text-blue-ink cursor-pointer text-xs">
            Show the pasted text
          </summary>
          <p className="text-ink-muted mt-2 text-xs break-words whitespace-pre-wrap">
            {text}
          </p>
        </details>
      )}
      {/* The form comes before the grant application, so it has no Grant ID. */}
      {!form && (
        <label className="block">
          Grant ID (optional)
          <Input value={grantId} onChange={(e) => setGrantId(e.target.value)} />
        </label>
      )}
      {rows.map((row, i) => (
        <fieldset
          key={row.key}
          disabled={row.added || saving}
          className="border-line space-y-2 border-t pt-3"
        >
          <div className="flex items-center justify-between">
            <span className="font-medium">
              Person {i + 1}
              {row.jobTitle && (
                <span className="text-ink-muted font-normal">
                  {" "}
                  · {row.jobTitle}
                </span>
              )}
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
                        notThem: undefined,
                        without: undefined,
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
            <SamePerson
              key={row.existing.id}
              row={row}
              existing={row.existing}
              updates={Boolean(row.requestKey)}
              choice={choiceOf(row)}
              onSame={() =>
                patchRow(row.key, {
                  personId: row.existing!.id,
                  notThem: undefined,
                  without: undefined,
                  error: null,
                })
              }
              onNew={(shared) =>
                patchRow(row.key, {
                  personId: null,
                  notThem: row.existing!.id,
                  without: [...(row.without ?? []), ...shared],
                  error: null,
                })
              }
            />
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
            saving ||
            needsClass ||
            waiting.some((r) => r.existing && !choiceOf(r)) ||
            (newCompany && companyChecked !== newCompany) ||
            (!form && !waiting.length && !grantId.trim())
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
