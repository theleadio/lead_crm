"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { DateField } from "@/components/date-field";
import { Toast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { type SeatState, seatAndPay } from "@/lib/classes/seat-and-pay";
import type { CompanyListItem } from "@/lib/companies/types";
import {
  type PastedPerson,
  companyNote,
  flagUnclear,
  sortPasted,
} from "@/lib/deals/hrdc-paste";
import { formatMoneyMyr } from "@/lib/format/money";
import type { ListResponse, PersonDetail } from "@/lib/people/types";
import {
  type PasteRow,
  PersonFields,
  choiceOf,
  savePerson,
} from "../../deals/[id]/paste-people";
import { messageOf } from "../../deals/[id]/save-field";

const FIELD =
  "border-line-strong bg-surface-sunken text-ink focus-visible:outline-focus-ring mt-1 w-full rounded-md border p-2 focus-visible:outline-2 focus-visible:outline-offset-2";

// What is already saved for a row, so pressing Save all again goes on from
// there and never adds a seat or a payment twice.
type Row = PasteRow &
  SeatState & {
    // They are at another company in the CRM; staff say if they moved.
    otherCompany?: { personId: string; name: string; payingId: string };
    moved?: boolean;
  };
// Asked only while it is still that person and that paying company.
const askMoved = (r: Row, payingId: string) =>
  r.otherCompany !== undefined &&
  r.otherCompany.personId === r.personId &&
  r.otherCompany.payingId === payingId;
const seated = (r: Row) => Boolean(r.seatId || r.seatUnsure);
type CompanyOption = Pick<CompanyListItem, "id" | "legalName">;

const today = () =>
  new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kuala_Lumpur" });
const isMoney = (s: string) => /^\d{1,10}(\.\d{1,2})?$/.test(s);
const toRow = (p: PastedPerson & { fix?: string }, key: number): Row => ({
  ...p,
  key,
  personId: null,
  existing: null,
  error: null,
  added: false,
});
// A phone that is only a bare WhatsApp contact is taken to be the same person
// BEFORE saving, shown in the row with "Same person" chosen and "Different
// person" one press away. Not when two rows share the phone.
async function withBareMatches(list: Row[]): Promise<Row[]> {
  const digits = (r: Row) => r.phone.replace(/\D/g, "");
  return Promise.all(
    list.map(async (r) => {
      const d = digits(r);
      if (!d || list.filter((x) => digits(x) === d).length !== 1) return r;
      try {
        const res = await fetch(
          `/api/people/phone-match?phone=${encodeURIComponent(r.phone)}`,
        );
        if (!res.ok) return r;
        const { match } = (await res.json()) as {
          match: { id: string; fullName: string; bare: boolean } | null;
        };
        if (!match?.bare) return r;
        return {
          ...r,
          existing: { id: match.id, fullName: match.fullName },
          personId: match.id,
          joined: match.fullName,
        };
      } catch {
        return r;
      }
    }),
  );
}
const JSON_POST = (body: object, headers = {}) => ({
  method: "POST",
  headers: { "Content-Type": "application/json", ...headers },
  body: JSON.stringify(body),
});

// Paste a list of people and add them all to this class: their records, their
// company, the price they paid and the bank transfer. For anyone but HRDC,
// whose people are added on their deal (Daphne, 24 Dec 2026).
export function AddSeveral({
  classId,
  classPriceMyr,
  classLanguage,
  seatsLeft,
}: {
  classId: string;
  classPriceMyr: string | null;
  // What new people are written to in.
  classLanguage: "en" | "zh";
  // Free seats now; null when the class has no limit.
  seatsLeft: number | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        Add several people
      </Button>
      {open && (
        <SeveralDialog
          classId={classId}
          classPriceMyr={classPriceMyr}
          classLanguage={classLanguage}
          seatsLeft={seatsLeft}
          onClose={(added) => {
            setOpen(false);
            if (added)
              setDone(
                `${added} ${added === 1 ? "person" : "people"} added to this class.`,
              );
          }}
          onSaved={() => router.refresh()}
        />
      )}
      <Toast message={done} onDismiss={() => setDone(null)} />
    </>
  );
}

function SeveralDialog({
  classId,
  classPriceMyr,
  classLanguage,
  seatsLeft,
  onClose,
  onSaved,
}: {
  classId: string;
  classPriceMyr: string | null;
  // What new people are written to in.
  classLanguage: "en" | "zh";
  seatsLeft: number | null;
  onClose: (added: number) => void;
  onSaved: () => void;
}) {
  const [text, setText] = useState("");
  const [rows, setRows] = useState<Row[] | null>(null);
  // Named as the company's contact, so perhaps not coming.
  const [pics, setPics] = useState<PastedPerson[]>([]);
  const [payer, setPayer] = useState<"company" | "self">("company");
  const [company, setCompany] = useState("");
  const [address, setAddress] = useState("");
  const [registrationNo, setRegistrationNo] = useState("");
  const [billingEmail, setBillingEmail] = useState("");
  const [companyPhone, setCompanyPhone] = useState("");
  // Companies already here by that name; "" adds it as new.
  const [matches, setMatches] = useState<CompanyOption[]>([]);
  const [companyId, setCompanyId] = useState("");
  const [price, setPrice] = useState(classPriceMyr ?? "");
  const [paid, setPaid] = useState(false);
  const [paidOn, setPaidOn] = useState(today);
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  // Known at once, unlike `busy`: two presses in one instant save only once.
  const saving = useRef(false);
  const [error, setError] = useState<string | null>(null);

  const waiting = rows?.filter((r) => !r.added) ?? [];
  const added = (rows?.length ?? 0) - waiting.length;
  // Shared by everybody, so fixed once somebody was saved with them.
  const started = Boolean(rows?.some(seated));
  const amount = price.trim();
  const patchRow = (key: number, patch: Partial<Row>) =>
    setRows(
      (all) => all && all.map((r) => (r.key === key ? { ...r, ...patch } : r)),
    );

  // Only the newest search counts: an older one can answer late.
  const search = useRef(0);
  async function similar(name: string): Promise<CompanyOption[]> {
    const res = await fetch(
      `/api/companies?filter[similarTo]=${encodeURIComponent(name.trim())}&limit=10`,
    );
    if (!res.ok) throw new Error("Couldn't check the company list.");
    return ((await res.json()) as ListResponse<CompanyListItem>).data;
  }
  async function findCompany(name: string) {
    const mine = ++search.current;
    setMatches([]);
    setCompanyId("");
    if (!name.trim()) return;
    const found = await similar(name);
    if (mine !== search.current) return;
    setMatches(found);
    setCompanyId(found[0]?.id ?? "");
  }

  async function sort() {
    const sorted = sortPasted(text);
    setError(null);
    if (!sorted.people.length) {
      setError(
        "Nobody found. Each person needs a name and an email, phone or IC number.",
      );
      return;
    }
    setBusy(true);
    try {
      await findCompany(sorted.company);
      setCompany(sorted.company);
      setAddress(sorted.address);
      setRegistrationNo(sorted.registrationNo ?? "");
      setBillingEmail(sorted.companyEmail ?? "");
      setCompanyPhone(sorted.companyPhone ?? "");
      setPayer(sorted.company ? "company" : "self");
      setPics(sorted.people.filter((p) => p.pic));
      const list = flagUnclear(
        text,
        sorted.people.filter((p) => !p.pic),
      ).map(toRow);
      setRows(await withBareMatches(list));
    } catch {
      setError("Couldn't check the company list. Press Sort details again.");
    } finally {
      setBusy(false);
    }
  }

  // The company they are linked to: chosen, or added once.
  async function saveCompany(): Promise<string | null> {
    if (payer === "self") return null;
    if (companyId) return companyId;
    // Looked up again here: the search may still be running, or an earlier
    // Save may have added it without us hearing back.
    search.current++;
    const found = await similar(company);
    const unseen = found.find((c) => !matches.some((m) => m.id === c.id));
    if (unseen) {
      setMatches(found);
      setCompanyId(unseen.id);
      throw new Error(
        `${unseen.legalName} is already in the CRM. Check the company above, then press Save again.`,
      );
    }
    const res = await fetch(
      "/api/companies",
      JSON_POST({
        legalName: company.trim(),
        billingAddress: address,
        registrationNo,
        billingEmail,
      }),
    );
    if (!res.ok)
      throw new Error(await messageOf(res, "Couldn't add this company."));
    const { id } = await res.json();
    setMatches((all) => [...all, { id, legalName: company.trim() }]);
    setCompanyId(id);
    return id;
  }

  // One person, step by step; `keep` remembers each step that was saved.
  async function addRow(
    row: Row,
    company: string | null,
    keep: (patch: Partial<Row>) => void,
  ): Promise<Partial<Row>> {
    const person = await savePerson(row, false, classLanguage);
    if ("stop" in person) return person.stop;
    keep(person);
    const { personId } = person;

    const other = company !== null && askMoved({ ...row, personId }, company);
    if (company && !person.created && !other) {
      const res = await fetch(`/api/people/${personId}`);
      if (!res.ok)
        return { error: await messageOf(res, "Couldn't open their record.") };
      const { person: now } = (await res.json()) as PersonDetail;
      if (now.companyId && now.companyId !== company)
        return {
          otherCompany: {
            personId,
            name: now.companyName ?? "",
            payingId: company,
          },
          moved: undefined,
          error: null,
        };
    }

    let hasSeat = Boolean(row.seatId);
    const seat = await seatAndPay(
      {
        personId,
        classId,
        payer,
        amount,
        ...(paid && {
          payment: {
            paidOn,
            ...(reference.trim() && { referenceNo: reference.trim() }),
          },
        }),
      },
      row,
      (patch) => {
        hasSeat ||= Boolean(patch.seatId);
        keep(patch);
      },
    );

    // After the seat, so a full class links nobody to the company.
    if (company && hasSeat) {
      const res = await fetch(
        `/api/companies/${company}/members`,
        JSON_POST({ personId, replaceCurrent: other && row.moved === true }),
      );
      const code = res.ok ? null : (await res.clone().json()).error?.code;
      // "duplicate": they already work there.
      if (code && code !== "duplicate")
        return {
          error: `Added, but not linked to the company: ${await messageOf(res, "try again.")}`,
        };
    }
    return "added" in seat ? { added: true, error: null } : seat;
  }

  async function save() {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setError(null);
    let failed = 0;
    try {
      const linkTo = await saveCompany();
      // One at a time: two people can be fighting over the last seat.
      for (const row of waiting) {
        const patch = await addRow(row, linkTo, (p) =>
          patchRow(row.key, p),
        ).catch(() => ({ error: "Couldn't save — check your connection." }));
        patchRow(row.key, patch);
        if (!("added" in patch && patch.added)) failed++;
      }
      onSaved();
      if (!failed) return onClose(added + waiting.length);
      const total = rows?.length ?? 0;
      setError(
        `${total - failed} of ${total} saved. ${failed} ${failed === 1 ? "person needs" : "people need"} your attention below (marked “not saved yet”). Fix or answer, then press Save again.`,
      );
      // Take staff to the first one that is not saved.
      setTimeout(
        () =>
          document
            .querySelector("[data-unsaved='true']")
            ?.scrollIntoView({ block: "center", behavior: "smooth" }),
        50,
      );
    } catch (e) {
      setError(
        e instanceof Error && !(e instanceof TypeError)
          ? e.message
          : "Couldn't save — check your connection.",
      );
    }
    saving.current = false;
    setBusy(false);
  }

  // Closing with somebody still unsaved would lose them quietly.
  const unsaved = waiting.filter(
    (r) => r.error || r.fix || (r.existing && !choiceOf(r)),
  );
  function leave() {
    if (
      unsaved.length &&
      !window.confirm(
        `${unsaved.length} ${unsaved.length === 1 ? "person is" : "people are"} NOT saved yet (waiting for a choice or a correction). Close anyway?`,
      )
    )
      return;
    onClose(added);
  }

  // Seats the people still waiting would take. Told before anybody is saved,
  // so nobody is created without a seat.
  const needSeats = waiting.filter((r) => !seated(r)).length;
  const tooMany = seatsLeft !== null && needSeats > seatsLeft;

  const missing = !waiting.length
    ? "Nobody left to add."
    : tooMany
      ? `Only ${seatsLeft} ${seatsLeft === 1 ? "seat is" : "seats are"} left and ${needSeats} people need one. Remove ${needSeats - seatsLeft!} of them, or ask a super admin to raise the class capacity. Nobody is saved until it fits.`
      : payer === "company" && !company.trim()
        ? "Fill in the company's name."
        : waiting.some((r) => r.fix)
          ? "Check the rows marked in red first: something in the pasted text could not be used. Touch a row to confirm it."
          : waiting.some((r) => !r.fullName.trim())
            ? "Fill in everyone's name."
            : amount && !isMoney(amount)
              ? "Enter a price like 190 or 190.00."
              : paid && !(Number(amount) > 0)
                ? "Enter the price each of them paid."
                : paid && !paidOn
                  ? "Pick the date the money came in."
                  : waiting.some((r) => r.existing && !choiceOf(r))
                    ? "Choose who the person already in the CRM is."
                    : payer === "company" &&
                        waiting.some(
                          (r) =>
                            askMoved(r, companyId) && r.moved === undefined,
                        )
                      ? "Say whether they moved to this company."
                      : null;

  return (
    <Dialog open onOpenChange={(next) => !next && !saving.current && leave()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Add several people to this class</DialogTitle>
          <DialogDescription>
            For HRDC participants, use their HRDC deal instead.
          </DialogDescription>
        </DialogHeader>

        {!rows ? (
          <label className="text-sm">
            Paste their details (names, email, phone, company)
            <textarea
              rows={10}
              maxLength={20000}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={
                "Company: ABC Sdn Bhd\n\n1. Tan Mei Ling\nEmail: mei@example.com\nMobile: 012-345 6789"
              }
              className={FIELD}
            />
          </label>
        ) : (
          <div className="space-y-4 text-sm">
            <fieldset
              disabled={busy || started}
              className="grid gap-3 sm:grid-cols-2"
            >
              <label>
                Who is paying
                <select
                  className={FIELD}
                  value={payer}
                  onChange={(e) => setPayer(e.target.value as typeof payer)}
                >
                  <option value="company">Their company</option>
                  <option value="self">The students themselves</option>
                </select>
              </label>
              <label>
                Price each (MYR)
                <Input
                  inputMode="decimal"
                  className="mt-1"
                  value={price}
                  placeholder="The class price"
                  onChange={(e) => setPrice(e.target.value)}
                />
              </label>
              {payer === "company" && (
                <>
                  <label>
                    Company name
                    <Input
                      className="mt-1"
                      value={company}
                      onChange={(e) => {
                        setCompany(e.target.value);
                        // Another name: the match found before, or still being
                        // looked for, no longer fits.
                        search.current++;
                        setMatches([]);
                        setCompanyId("");
                      }}
                      onBlur={() => {
                        if (!matches.length)
                          findCompany(company).catch((e) =>
                            setError(e.message),
                          );
                      }}
                    />
                  </label>
                  <label>
                    In the CRM
                    <select
                      className={FIELD}
                      value={companyId}
                      onChange={(e) => setCompanyId(e.target.value)}
                    >
                      <option value="">
                        {company.trim()
                          ? `Add new: ${company.trim()}`
                          : "No company yet"}
                      </option>
                      {matches.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.legalName}
                        </option>
                      ))}
                    </select>
                  </label>
                  {!companyId && (
                    <>
                      <label>
                        Registration no. (optional)
                        <Input
                          className="mt-1"
                          value={registrationNo}
                          onChange={(e) => setRegistrationNo(e.target.value)}
                        />
                      </label>
                      <label>
                        Billing email (optional)
                        <Input
                          className="mt-1"
                          value={billingEmail}
                          onChange={(e) => setBillingEmail(e.target.value)}
                        />
                      </label>
                      <label className="sm:col-span-2">
                        Address of the new company (optional)
                        <Input
                          className="mt-1"
                          value={address}
                          onChange={(e) => setAddress(e.target.value)}
                        />
                      </label>
                    </>
                  )}
                </>
              )}
              {/* A new company's details are in the boxes above. */}
              {companyNote(
                payer === "company" && !companyId
                  ? { address: "", companyPhone }
                  : {
                      address,
                      registrationNo,
                      companyEmail: billingEmail,
                      companyPhone,
                    },
                false,
              ).map((line) => (
                <p
                  key={line}
                  className="text-ink-muted text-xs break-words sm:col-span-2"
                >
                  {line}
                </p>
              ))}
            </fieldset>

            <fieldset disabled={busy || started} className="space-y-3">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={paid}
                  onChange={(e) => setPaid(e.target.checked)}
                />
                They have paid by bank transfer
              </label>
              {paid && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <label>
                    Date the money came in
                    <DateField
                      value={paidOn}
                      max={today()}
                      onChange={setPaidOn}
                      disabled={busy || started}
                      className="mt-1"
                    />
                  </label>
                  <label>
                    Reference, e.g. the Bukku number (optional)
                    <Input
                      className="mt-1"
                      maxLength={100}
                      value={reference}
                      onChange={(e) => setReference(e.target.value)}
                    />
                  </label>
                </div>
              )}
              <p className="text-ink-muted text-xs">
                {paid
                  ? `Everyone becomes Confirmed and Paid${
                      isMoney(amount) && waiting.length
                        ? `: ${waiting.length} × ${formatMoneyMyr(amount)} = ${formatMoneyMyr(waiting.length * Number(amount))}`
                        : ""
                    }. The bank slip can be added on each person's enrolment page.`
                  : "Everyone gets a seat as Payment pending until a payment is recorded."}
              </p>
            </fieldset>

            <p className="text-ink-muted text-xs">
              Found {rows.length} {rows.length === 1 ? "person" : "people"}.
              Check them before you save.
              {seatsLeft !== null &&
                ` This class has ${seatsLeft} ${seatsLeft === 1 ? "seat" : "seats"} left.`}{" "}
              {pics.length > 0 && (
                <>
                  Left out as the contact person:{" "}
                  {pics.map((p) => p.fullName || p.email || p.phone).join(", ")}
                  .{" "}
                  <button
                    type="button"
                    disabled={busy}
                    className="text-blue-ink underline"
                    onClick={() => {
                      setRows([
                        ...rows,
                        ...pics.map((p, i) => toRow(p, 1000 + i)),
                      ]);
                      setPics([]);
                    }}
                  >
                    They are coming too
                  </button>
                </>
              )}
            </p>
            {rows.map((row, i) => (
              <div
                key={row.key}
                data-unsaved={
                  !row.added &&
                  Boolean(
                    row.error || row.fix || (row.existing && !choiceOf(row)),
                  )
                }
                className="space-y-2"
              >
                <PersonFields
                  row={row}
                  number={i + 1}
                  saving={busy}
                  locked={seated(row)}
                  onChange={(patch) => patchRow(row.key, patch)}
                  onRemove={() =>
                    setRows(rows.filter((r) => r.key !== row.key))
                  }
                />
                {payer === "company" &&
                  !row.added &&
                  askMoved(row, companyId) && (
                    <fieldset disabled={busy} className="space-y-1">
                      <legend className="text-warning">
                        In the CRM they work at {row.otherCompany!.name}. Did
                        they move to {company.trim()}?
                      </legend>
                      {(
                        [
                          [true, "Yes, they moved"],
                          [false, "No, keep both companies"],
                        ] as const
                      ).map(([moved, label]) => (
                        <label key={label} className="flex items-center gap-2">
                          <input
                            type="radio"
                            name={`moved-${row.key}`}
                            checked={row.moved === moved}
                            onChange={() => patchRow(row.key, { moved })}
                          />
                          {label}
                        </label>
                      ))}
                    </fieldset>
                  )}
              </div>
            ))}
          </div>
        )}

        {error && (
          <p role="alert" className="text-danger text-sm">
            {error}
          </p>
        )}
        {rows && missing && !busy && (
          <p className="text-warning text-sm">{missing}</p>
        )}

        <DialogFooter>
          {rows && !started && (
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => {
                setRows(null);
                setError(null);
              }}
            >
              Back to the text
            </Button>
          )}
          <Button variant="outline" disabled={busy} onClick={leave}>
            {added ? "Close" : "Cancel"}
          </Button>
          {rows ? (
            <Button disabled={busy || missing !== null} onClick={save}>
              {busy
                ? "Saving…"
                : `Save ${waiting.length === 1 ? "1 person" : `all ${waiting.length}`}`}
            </Button>
          ) : (
            <Button disabled={busy || !text.trim()} onClick={sort}>
              {busy ? "Sorting…" : "Sort details"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
