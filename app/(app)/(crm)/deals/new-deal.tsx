"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { PersonSearch } from "@/components/person-search";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { CompanyListItem } from "@/lib/companies/types";
import type { CourseListItem } from "@/lib/courses/service";
import { suggestDealValue } from "@/lib/deals/format";
import { companyNote, sameName, sortPasted } from "@/lib/deals/hrdc-paste";
import type { TransferTarget } from "@/lib/enrolments/types";
import { classFullName } from "@/lib/classes/types";
import { formatMoneyMyr } from "@/lib/format/money";
import type { ListResponse } from "@/lib/people/types";
import { carryPaste } from "./[id]/paste-details";

// §9.5 / §9.2 "New deal". The deal opens in `new` and the stage moves only on
// the board or §9.6, so this form has no stage. Everything but the person is
// optional — a deal is often opened on a phone call, before the course or the
// value is known — and the rest is filled in on the deal itself.
//
// The courses here are the active ones (§9.5 v1.6: retired courses stay on
// the board's filter so their old deals are findable, but nobody opens a new
// deal on one).

const SELECT =
  "border-line-strong bg-surface-sunken text-ink focus-visible:outline-focus-ring mt-1 w-full rounded-md border p-2 focus-visible:outline-2 focus-visible:outline-offset-2";

type CompanyOption = Pick<CompanyListItem, "id" | "legalName">;
type Pasted = ReturnType<typeof sortPasted> & {
  text: string;
  // Which of the people is the deal's contact; -1 is somebody else.
  contact: number;
  // Whether each of the people attends. A PIC may not.
  attending: boolean[];
  // Companies already here by that name; "" adds the pasted one as new.
  companies: CompanyOption[];
  companyId: string;
};

// The people listed, or the number the message gives when it names fewer.
const headcountOf = (p: Pasted) =>
  String(
    Math.max(p.attending.filter(Boolean).length, Number(p.headcount ?? 0)) ||
      "",
  );

export function NewDeal({
  pipeline,
  person,
  label = "New deal",
  canPaste = false,
  canAddPerson = false,
}: {
  pipeline: "individual" | "corporate";
  // Fixed when the dialog is opened from a person's own screen (§9.2);
  // searched for when it comes from the board.
  person?: { id: string; fullName: string };
  label?: string;
  // HRDC board, Finance and super admin: start from the company's own message.
  canPaste?: boolean;
  // Who may add a person (the People screen's rule): the search then offers
  // to add whoever was typed, in this same window.
  canAddPerson?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<{ id: string; fullName: string } | null>(
    person ?? null,
  );
  const [courses, setCourses] = useState<CourseListItem[]>([]);
  const [courseId, setCourseId] = useState("");
  const [amount, setAmount] = useState("");
  const [headcount, setHeadcount] = useState("");
  const [pasted, setPasted] = useState<Pasted | null>(null);
  // Kept with their course, so another course's classes are never offered.
  const [classes, setClasses] = useState<{
    courseId: string;
    items: TransferTarget[];
  } | null>(null);
  const [classId, setClassId] = useState("");
  // Typed here when the message has no name for the contact.
  const [picName, setPicName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Someone not in the CRM yet, typed into the search: created with the deal.
  const [fresh, setFresh] = useState<{
    fullName: string;
    email: string;
    phone: string;
  } | null>(null);
  // Who already has that email or phone, offered instead of a second record.
  const [already, setAlready] = useState<{
    id: string;
    fullName: string;
    on: string;
  } | null>(null);
  const nameless =
    pasted?.contact !== undefined &&
    pasted.contact >= 0 &&
    !pasted.people[pasted.contact]?.fullName;

  useEffect(() => {
    if (!open) return;
    fetch("/api/courses?active=true&limit=100")
      .then((res) => res.json())
      .then((b: ListResponse<CourseListItem>) => setCourses(b.data))
      .catch(() => setError("Couldn't load the course list."));
  }, [open]);

  // The pasted people get their seats in this class.
  const needsClass = canPaste && open && courseId !== "";
  const upcoming = classes?.courseId === courseId ? classes.items : null;
  useEffect(() => {
    if (!needsClass) return;
    let ignore = false;
    fetch(
      `/api/classes?when=upcoming&filter[courseId]=${encodeURIComponent(courseId)}&limit=100`,
    )
      .then(async (res) => {
        if (!res.ok) throw new Error();
        const items = (await res.json()).data as TransferTarget[];
        if (ignore) return;
        setClasses({ courseId, items });
        if (items.length === 1) setClassId(items[0].id);
      })
      .catch(() => {
        if (!ignore) setError("Couldn't load the classes.");
      });
    return () => {
      ignore = true;
    };
  }, [needsClass, courseId]);

  // §12.7: a number to start from, not the money. The same offer the §9.6
  // Value field makes.
  const hrdc = pipeline === "corporate";
  const course = courses.find((c) => c.id === courseId);
  const suggested = amount.trim()
    ? null
    : suggestDealValue(
        hrdc ? course?.hrdcFeeMyr : course?.listPriceMyr,
        headcount,
      );

  // Someone new, or whoever already has that email or phone.
  async function contactId(p: Pasted): Promise<string | null> {
    if (chosen) return chosen.id;
    const { icNumber, phone, email, ...pic } = p.people[p.contact];
    const fullName = pic.fullName || picName.trim();
    const res = await fetch("/api/people", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fullName,
        ...(icNumber && { icNumber }),
        ...(phone && { phone }),
        ...(email && { email }),
      }),
    });
    const body = await res.json();
    if (res.ok) {
      setChosen({ id: body.id, fullName: body.fullName });
      return body.id;
    }
    const e = body.error;
    if (e?.existing) {
      setChosen(e.existing);
      if (sameName(e.existing.fullName, fullName)) return e.existing.id;
      setError(
        `${e.existing.fullName || "Someone"} already has this email or phone. Press Create deal again to use their record as the contact, or press Change to pick someone else.`,
      );
    } else
      setError(
        `${fullName || "The contact"}: ${
          Object.values(e?.fields ?? {})[0]?.toString() ??
          e?.message ??
          "couldn't be added."
        } Correct the pasted text and sort it again.`,
      );
    return null;
  }

  async function companyId(p: Pasted): Promise<string | null> {
    if (p.companyId || !p.company) return p.companyId || null;
    const res = await fetch("/api/companies", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        legalName: p.company,
        ...(p.address && { billingAddress: p.address }),
        ...(p.registrationNo && { registrationNo: p.registrationNo }),
        ...(p.companyEmail && { billingEmail: p.companyEmail }),
      }),
    });
    const body = await res.json();
    if (!res.ok)
      throw new Error(body.error?.message ?? "Couldn't add this company.");
    // Kept, so pressing Create deal again doesn't add it twice.
    setPasted({
      ...p,
      companyId: body.id,
      companies: [...p.companies, { id: body.id, legalName: p.company }],
    });
    return body.id;
  }

  async function save() {
    if (!chosen && !pasted?.people.length && !fresh) return;
    setSaving(true);
    setError(null);
    setAlready(null);
    let leaving = false;
    try {
      if (fresh && !chosen) {
        // One request: the person and the deal are made together, or neither.
        const res = await fetch("/api/deals", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            pipeline,
            newPerson: {
              fullName: fresh.fullName.trim(),
              ...(fresh.email.trim() && { email: fresh.email.trim() }),
              ...(fresh.phone.trim() && { phone: fresh.phone.trim() }),
            },
            ...(courseId && { courseId }),
            ...(classId && { classId }),
            ...(amount.trim() && { amountMyr: amount.trim() }),
            ...(pipeline === "corporate" &&
              headcount.trim() && { headcount: Number(headcount) }),
          }),
        });
        const body = await res.json().catch(() => null);
        if (res.status === 409 && body?.error?.existing) {
          setAlready({
            ...body.error.existing,
            on: body.error.fields ? Object.keys(body.error.fields)[0] : "email",
          });
          return;
        }
        if (!res.ok) {
          setError(
            (Object.values(body?.error?.fields ?? {})[0] as
              string | undefined) ??
              body?.error?.message ??
              "Couldn't create this deal.",
          );
          return;
        }
        leaving = true;
        router.push(`/deals/${body.id}`);
        return;
      }
      const personId = pasted?.people.length
        ? await contactId(pasted)
        : chosen!.id;
      if (!personId) return;
      const company = pasted && (await companyId(pasted));
      const res = await fetch("/api/deals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pipeline,
          personId,
          ...(company && { companyId: company }),
          ...(courseId && { courseId }),
          ...(classId && { classId }),
          ...(amount.trim() && { amountMyr: amount.trim() }),
          ...(pipeline === "corporate" &&
            headcount.trim() && { headcount: Number(headcount) }),
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(body?.error?.message ?? "Couldn't create this deal.");
        return;
      }
      if (pasted)
        carryPaste(body.id, {
          text: pasted.text,
          people: pasted.people
            .map((p, i) =>
              i === pasted.contact && !p.fullName
                ? { ...p, fullName: picName.trim() }
                : p,
            )
            .filter((_, i) => pasted.attending[i]),
          classId,
        });
      // Straight to the new deal: company, funding type and the HRDC fields
      // are edited there, and a board column would hide it below the fold.
      leaving = true;
      router.push(`/deals/${body.id}`);
    } catch (e) {
      setError(
        e instanceof Error && !(e instanceof TypeError)
          ? e.message
          : "Couldn't save — check your connection.",
      );
    } finally {
      // Stays off while the deal opens: a second press would make a second one.
      if (!leaving) setSaving(false);
    }
  }

  function close() {
    setOpen(false);
    setChosen(person ?? null);
    setCourseId("");
    setClassId("");
    setAmount("");
    setHeadcount("");
    setPasted(null);
    setPicName("");
    setFresh(null);
    setAlready(null);
    setError(null);
  }

  // First where a message can be pasted: the class decides what happens to it.
  const courseField = (
    <label className="text-sm">
      Course
      <select
        className={SELECT}
        value={courseId}
        onChange={(e) => {
          setCourseId(e.target.value);
          setClassId("");
        }}
      >
        <option value="">Not decided yet</option>
        {courses.map((c) => (
          <option key={c.id} value={c.id}>
            {c.code} — {c.nameEn}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <>
      <Button onClick={() => setOpen(true)}>{label}</Button>
      <Dialog
        open={open}
        onOpenChange={(next) => (next ? setOpen(true) : close())}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              New {pipeline === "corporate" ? "HRDC" : "individual"} deal
            </DialogTitle>
          </DialogHeader>

          {canPaste && (
            <>
              {courseField}
              <label className="text-sm">
                Class
                <select
                  className={SELECT}
                  value={classId}
                  disabled={!upcoming?.length}
                  onChange={(e) => setClassId(e.target.value)}
                >
                  <option value="">
                    {!courseId
                      ? "Pick the course first"
                      : !upcoming
                        ? "Loading…"
                        : upcoming.length
                          ? "Not decided yet"
                          : "This course has no upcoming class"}
                  </option>
                  {upcoming?.map((c) => (
                    <option key={c.id} value={c.id}>
                      {classFullName(c)} ({c.seatsAvailable} seats left)
                    </option>
                  ))}
                </select>
                <span className="text-ink-muted mt-1 block text-xs">
                  {classId
                    ? "Create deal adds everyone ticked as Participant to this class."
                    : "Without a class, the people in the message are not added as participants yet."}
                </span>
              </label>
            </>
          )}

          {canPaste && (
            <PasteStart
              pasted={pasted}
              onChange={(next) => {
                setPasted(next);
                if (next.attending !== pasted?.attending)
                  setHeadcount(headcountOf(next));
                setError(null);
              }}
              onSorted={(next) => {
                setPasted(next);
                setPicName("");
                setChosen(person ?? null);
                setError(null);
                if (next.people.length || next.headcount)
                  setHeadcount(headcountOf(next));
              }}
            />
          )}

          {!chosen && pasted && pasted.people.length > 0 ? (
            <label className="text-sm">
              Contact (PIC)
              <select
                className={SELECT}
                value={pasted.contact}
                onChange={(e) =>
                  setPasted({ ...pasted, contact: Number(e.target.value) })
                }
              >
                {pasted.people.map((p, i) => (
                  <option key={i} value={i}>
                    {p.fullName || p.email || p.phone || `Person ${i + 1}`}
                  </option>
                ))}
                <option value={-1}>Someone else…</option>
              </select>
            </label>
          ) : chosen ? (
            <p className="text-sm">
              <span className="font-semibold">{chosen.fullName}</span>{" "}
              {!person && (
                <button
                  type="button"
                  className="text-blue-ink underline"
                  onClick={() => {
                    setChosen(null);
                    setError(null);
                  }}
                >
                  Change
                </button>
              )}
            </p>
          ) : fresh ? (
            <NewPersonFields
              value={fresh}
              onChange={(next) => {
                setFresh(next);
                setAlready(null);
                setError(null);
              }}
              onBack={() => {
                setFresh(null);
                setAlready(null);
                setError(null);
              }}
              already={already}
              onUse={(p) => {
                setChosen({ id: p.id, fullName: p.fullName });
                setFresh(null);
                setAlready(null);
              }}
            />
          ) : (
            <PersonSearch
              onPick={setChosen}
              onAddNew={
                canAddPerson && !pasted
                  ? (typed) => setFresh(startingFrom(typed))
                  : undefined
              }
            />
          )}
          {!chosen && pasted?.people[pasted.contact] && nameless && (
            <label className="text-sm">
              Contact&apos;s full name
              <Input
                value={picName}
                onChange={(e) => {
                  setPicName(e.target.value);
                  setError(null);
                }}
                placeholder="The message has no name for them"
              />
            </label>
          )}
          {!chosen && pasted?.contact === -1 && pasted.people.length > 0 && (
            <PersonSearch
              onPick={setChosen}
              emptyText='Nobody found. Add a line such as "PIC: name, phone, email" to the message and sort it again.'
            />
          )}

          {!canPaste && courseField}

          {pipeline === "corporate" && (
            <label className="text-sm">
              Headcount
              <Input
                type="number"
                min={1}
                step={1}
                value={headcount}
                onChange={(e) => setHeadcount(e.target.value)}
                placeholder="How many students"
              />
            </label>
          )}

          <label className="text-sm">
            Value (MYR)
            <Input
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="e.g. 4500"
            />
            {suggested && (
              <p className="text-ink-muted mt-1 text-xs">
                <button
                  type="button"
                  className="text-blue-ink underline"
                  onClick={() => setAmount(suggested.amount)}
                >
                  Use {formatMoneyMyr(suggested.amount)}
                </button>{" "}
                —{" "}
                {suggested.seats > 1
                  ? `${hrdc ? "HRDC fee" : "list price"} × ${suggested.seats} seats`
                  : hrdc
                    ? "the course's HRDC fee"
                    : "the course list price, before any discount"}
              </p>
            )}
          </label>

          {error && (
            <p role="alert" className="text-danger text-sm">
              {error}
            </p>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button
              onClick={save}
              disabled={
                (!chosen && fresh && !fresh.fullName.trim()) ||
                (!chosen &&
                  !fresh &&
                  (!pasted?.people.length ||
                    pasted.contact === -1 ||
                    (nameless && !picName.trim()))) ||
                saving
              }
            >
              {saving ? "Creating…" : "Create deal"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

// The company's own message, sorted into the fields below. With a class
// picked, the participants are saved as the deal's page opens.
function PasteStart({
  pasted,
  onChange,
  onSorted,
}: {
  pasted: Pasted | null;
  onChange: (next: Pasted) => void;
  onSorted: (next: Pasted) => void;
}) {
  const [text, setText] = useState("");
  const [sorting, setSorting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function sort() {
    const sorted = sortPasted(text);
    setError(null);
    if (!sorted.company && !sorted.people.length) {
      setError("Nothing found. Fill in the fields below instead.");
      return;
    }
    setSorting(true);
    let companies: CompanyOption[] = [];
    try {
      if (sorted.company) {
        const res = await fetch(
          `/api/companies?filter[similarTo]=${encodeURIComponent(sorted.company)}&limit=10`,
        );
        if (!res.ok) throw new Error();
        companies = ((await res.json()) as ListResponse<CompanyListItem>).data;
      }
    } catch {
      setError("Couldn't check the company list. Press Sort details again.");
      return;
    } finally {
      setSorting(false);
    }
    onSorted({
      ...sorted,
      text,
      // The PIC if the message names one, else the first person.
      contact: Math.max(
        0,
        sorted.people.findIndex((p) => p.pic),
      ),
      attending: sorted.people.map((p) => !p.pic),
      companies,
      // The list holds only the same name, give or take "Sdn Bhd".
      companyId: companies[0]?.id ?? "",
    });
  }

  return (
    <div className="space-y-2 text-sm">
      <label htmlFor="new-deal-paste">
        Paste the company&apos;s message (optional)
      </label>
      <p id="new-deal-paste-hint" className="text-ink-muted text-xs">
        The PIC is the first person in the list, or the name after
        &quot;PIC:&quot;.
      </p>
      <textarea
        id="new-deal-paste"
        aria-describedby="new-deal-paste-hint"
        rows={5}
        maxLength={20000}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Company, address, participants, email, phone…"
        className={SELECT}
      />
      <Button
        type="button"
        variant="outline"
        disabled={!text.trim() || sorting}
        onClick={sort}
      >
        {sorting ? "Sorting…" : "Sort details"}
      </Button>
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      {pasted && (
        <>
          <p role="status" className="text-ink-muted">
            Found {pasted.people.length}{" "}
            {pasted.people.length === 1 ? "person" : "people"}. If anything is
            wrong, correct the text above and sort it again. Untick a PIC who is
            not attending.
          </p>
          {pasted.people.length > 0 && (
            <ul className="border-line divide-line divide-y rounded-md border">
              {pasted.people.map((p, i) => (
                <li
                  key={i}
                  className="flex items-center justify-between gap-3 px-3 py-2"
                >
                  <span className="min-w-0 break-words">
                    {p.fullName || <span className="text-danger">No name</span>}
                    <span className="text-ink-muted block text-xs">
                      {[
                        `IC: ${p.icNumber || "not given"}`,
                        p.phone && `Phone: ${p.phone}`,
                        p.email,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                  <label className="flex shrink-0 items-center gap-2 text-xs">
                    <input
                      type="checkbox"
                      checked={pasted.attending[i]}
                      onChange={(e) =>
                        onChange({
                          ...pasted,
                          attending: pasted.attending.map((was, j) =>
                            j === i ? e.target.checked : was,
                          ),
                        })
                      }
                    />
                    Participant
                  </label>
                </li>
              ))}
            </ul>
          )}
          {pasted.company && (
            <label className="block">
              Company
              <select
                className={SELECT}
                value={pasted.companyId}
                onChange={(e) =>
                  onChange({ ...pasted, companyId: e.target.value })
                }
              >
                <option value="">Add new: {pasted.company}</option>
                {pasted.companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.legalName}
                  </option>
                ))}
              </select>
            </label>
          )}
          {companyNote(
            pasted,
            Boolean(pasted.company) && !pasted.companyId,
          ).map((line) => (
            <p key={line} className="text-ink-muted text-xs break-words">
              {line}
            </p>
          ))}
        </>
      )}
    </div>
  );
}

// What was typed into the search, put in the field it most likely belongs to.
function startingFrom(typed: string) {
  const t = typed.trim();
  if (t.includes("@")) return { fullName: "", email: t, phone: "" };
  if (/^[+\d][\d\s()-]{5,}$/.test(t))
    return { fullName: "", email: "", phone: t };
  return { fullName: t, email: "", phone: "" };
}

// Name, email and phone for someone who is not in the CRM yet. Nothing is
// sent to them and no marketing consent is given by adding them here.
function NewPersonFields({
  value,
  onChange,
  onBack,
  already,
  onUse,
}: {
  value: { fullName: string; email: string; phone: string };
  onChange: (next: { fullName: string; email: string; phone: string }) => void;
  onBack: () => void;
  already: { id: string; fullName: string; on: string } | null;
  onUse: (p: { id: string; fullName: string }) => void;
}) {
  return (
    <div className="space-y-2">
      <p className="text-sm">
        <span className="font-semibold">New person</span>{" "}
        <button
          type="button"
          className="text-blue-ink underline"
          onClick={onBack}
        >
          Search again
        </button>
      </p>
      <label className="block text-sm">
        Full name
        <Input
          value={value.fullName}
          onChange={(e) => onChange({ ...value, fullName: e.target.value })}
        />
      </label>
      <label className="block text-sm">
        Email
        <Input
          type="email"
          value={value.email}
          onChange={(e) => onChange({ ...value, email: e.target.value })}
        />
      </label>
      <label className="block text-sm">
        Phone
        <Input
          inputMode="tel"
          value={value.phone}
          onChange={(e) => onChange({ ...value, phone: e.target.value })}
        />
      </label>
      {already && (
        <p role="alert" className="text-sm">
          {already.fullName || "Someone"} already has this{" "}
          {already.on === "phone" ? "phone number" : "email"}.{" "}
          <button
            type="button"
            className="text-blue-ink underline"
            onClick={() => onUse(already)}
          >
            Use {already.fullName || "them"} for this deal
          </button>
        </p>
      )}
    </div>
  );
}
