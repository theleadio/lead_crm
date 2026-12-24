"use client";

import { useState } from "react";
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
import { versionHeaders } from "@/lib/api/version-headers";
import type { CompanyListItem } from "@/lib/companies/types";
import { type PastedPerson, sortPasted } from "@/lib/deals/hrdc-paste";
import { formatMoneyMyr } from "@/lib/format/money";
import type { ListResponse } from "@/lib/people/types";
import {
  type PasteRow,
  PersonFields,
  choiceOf,
  savePerson,
} from "../../deals/[id]/paste-people";
import { messageOf, patchRecord } from "../../deals/[id]/save-field";

const FIELD =
  "border-line-strong bg-surface-sunken text-ink focus-visible:outline-focus-ring mt-1 w-full rounded-md border p-2 focus-visible:outline-2 focus-visible:outline-offset-2";

// What is already saved for a row, so pressing Save all again goes on from
// there and never adds a seat or a payment twice.
type Row = PasteRow & {
  inCompany?: boolean;
  seat?: { id: string; version: number };
  priced?: boolean;
};
type CompanyOption = Pick<CompanyListItem, "id" | "legalName">;

const today = () =>
  new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kuala_Lumpur" });
const isMoney = (s: string) => /^\d{1,10}(\.\d{1,2})?$/.test(s);
const toRow = (p: PastedPerson, key: number): Row => ({
  ...p,
  key,
  personId: null,
  existing: null,
  error: null,
  added: false,
});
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
}: {
  classId: string;
  classPriceMyr: string | null;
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
  onClose,
  onSaved,
}: {
  classId: string;
  classPriceMyr: string | null;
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
  // Companies already here by that name; "" adds it as new.
  const [matches, setMatches] = useState<CompanyOption[]>([]);
  const [companyId, setCompanyId] = useState("");
  const [price, setPrice] = useState(classPriceMyr ?? "");
  const [paid, setPaid] = useState(false);
  const [paidOn, setPaidOn] = useState(today);
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const waiting = rows?.filter((r) => !r.added) ?? [];
  const added = (rows?.length ?? 0) - waiting.length;
  // Shared by everybody, so fixed once somebody was saved with them.
  const started = Boolean(rows?.some((r) => r.seat));
  const amount = price.trim();
  const patchRow = (key: number, patch: Partial<Row>) =>
    setRows(
      (all) => all && all.map((r) => (r.key === key ? { ...r, ...patch } : r)),
    );

  async function findCompany(name: string) {
    setMatches([]);
    setCompanyId("");
    if (!name.trim()) return;
    const res = await fetch(
      `/api/companies?filter[similarTo]=${encodeURIComponent(name.trim())}&limit=10`,
    );
    if (!res.ok) throw new Error("Couldn't check the company list.");
    const found = ((await res.json()) as ListResponse<CompanyListItem>).data;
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
      setPayer(sorted.company ? "company" : "self");
      setPics(sorted.people.filter((p) => p.pic));
      setRows(sorted.people.filter((p) => !p.pic).map(toRow));
    } catch {
      setError("Couldn't check the company list. Press Sort details again.");
    } finally {
      setBusy(false);
    }
  }

  // The company they are linked to: chosen, or added once.
  async function saveCompany(): Promise<string | null> {
    if (payer === "self" || companyId) return companyId || null;
    const res = await fetch(
      "/api/companies",
      JSON_POST({
        legalName: company.trim(),
        ...(address && { billingAddress: address }),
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
    const person = await savePerson(row);
    if ("stop" in person) return person.stop;
    keep(person);

    if (company && !row.inCompany) {
      const res = await fetch(
        `/api/companies/${company}/members`,
        JSON_POST({ personId: person.personId }),
      );
      const code = res.ok ? null : (await res.clone().json()).error?.code;
      // "duplicate": they already work there.
      if (code && code !== "duplicate")
        return { error: await messageOf(res, "Couldn't link the company.") };
      keep({ inCompany: true });
    }

    let seat = row.seat;
    if (!seat) {
      const res = await fetch(
        "/api/enrolments",
        JSON_POST({
          personId: person.personId,
          classId,
          status: "payment_pending",
          payerType: payer,
        }),
      );
      if (!res.ok)
        return { error: await messageOf(res, "Couldn't add their seat.") };
      seat = (await res.json()) as { id: string; version: number };
      keep({ seat });
    }

    if (!row.priced && amount && Number(amount) !== Number(classPriceMyr)) {
      const r = await patchRecord<{ version: number }>(
        `/api/enrolments/${seat.id}`,
        versionHeaders(seat.version),
        {
          price: { pricePaidMyr: amount, reason: "Added with several people" },
        },
      );
      if ("error" in r) return { error: r.error };
      seat = { id: seat.id, version: r.saved.version };
      keep({ seat, priced: true });
    }

    if (paid) {
      const res = await fetch(
        "/api/payments/manual",
        JSON_POST(
          {
            enrolmentId: seat.id,
            method: "bank_transfer",
            amountMyr: amount,
            paidOn,
            ...(reference.trim() && { referenceNo: reference.trim() }),
          },
          versionHeaders(seat.version),
        ),
      );
      if (!res.ok)
        return {
          error: `Added, but the payment was not saved: ${await messageOf(res, "try again.")}`,
        };
    }
    return { added: true, error: null };
  }

  async function save() {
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
      setError(
        `${failed} ${failed === 1 ? "person" : "people"} still to check. The rest are saved.`,
      );
    } catch (e) {
      setError(
        e instanceof Error && !(e instanceof TypeError)
          ? e.message
          : "Couldn't save — check your connection.",
      );
    }
    setBusy(false);
  }

  const missing = !waiting.length
    ? "Nobody left to add."
    : payer === "company" && !company.trim()
      ? "Fill in the company's name."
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
                : null;

  return (
    <Dialog open onOpenChange={(next) => !next && !busy && onClose(added)}>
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
                        // Another name: the match found before no longer fits.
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
                </>
              )}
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
              Check them before you save.{" "}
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
              <PersonFields
                key={row.key}
                row={row}
                number={i + 1}
                saving={busy}
                onChange={(patch) => patchRow(row.key, patch)}
                onRemove={() => setRows(rows.filter((r) => r.key !== row.key))}
              />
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
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => onClose(added)}
          >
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
