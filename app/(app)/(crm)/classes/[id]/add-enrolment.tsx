"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  NewPersonFields,
  type NewPersonValue,
  startingFrom,
} from "@/components/new-person-fields";
import { PersonSearch } from "@/components/person-search";
import { Toast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { PersonListItem } from "@/lib/people/types";

// §9.10 Roster Add, §9.11: enrol someone by hand. The person comes from the
// §9.1 search (no route of its own, design 7); the price and a reservation's
// hold are the server's (§8.3, §12.1), so this form never names an amount.
// `confirmed` is not offered: a payment (§9.12) or a status change gets there.
const STATUSES = [
  { value: "reserved", label: "Reserved (seat held)" },
  { value: "payment_pending", label: "Payment pending (offline payment)" },
] as const;

export function AddEnrolment({
  classId,
  canAddPerson = false,
}: {
  classId: string;
  // Who may add a person: the search then offers to add whoever was typed.
  canAddPerson?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [person, setPerson] = useState<PersonListItem | null>(null);
  const [status, setStatus] = useState<string>("reserved");
  const [payerType, setPayerType] = useState("self");
  const [fresh, setFresh] = useState<NewPersonValue | null>(null);
  const [already, setAlready] = useState<{
    id: string;
    fullName: string;
    on: string;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // §13: the roster refreshes in place, so the outcome is named here.
  const [done, setDone] = useState<string | null>(null);

  async function save() {
    if (!person && !fresh) return;
    setSaving(true);
    setError(null);
    setAlready(null);
    try {
      // Someone new goes in the same request as their seat: both or neither.
      const res = await fetch("/api/enrolments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(person
            ? { personId: person.id }
            : {
                newPerson: {
                  fullName: fresh!.fullName.trim(),
                  ...(fresh!.email.trim() && { email: fresh!.email.trim() }),
                  ...(fresh!.phone.trim() && { phone: fresh!.phone.trim() }),
                },
              }),
          classId,
          status,
          payerType,
        }),
      });
      if (!res.ok) {
        const payload = await res.json().catch(() => null);
        if (res.status === 409 && payload?.error?.existing && fresh) {
          setAlready({
            ...payload.error.existing,
            on: Object.keys(payload.error.fields ?? {})[0] ?? "email",
          });
          return;
        }
        setError(payload?.error?.message ?? "Couldn't add this enrolment.");
        return;
      }
      setDone(
        `${person?.fullName ?? fresh!.fullName.trim()} added to this class.`,
      );
      close();
      router.refresh();
    } catch {
      setError("Couldn't save — check your connection.");
    } finally {
      setSaving(false);
    }
  }

  function close() {
    setOpen(false);
    setPerson(null);
    setFresh(null);
    setAlready(null);
    setStatus("reserved");
    setPayerType("self");
    setError(null);
  }

  return (
    <>
      <Button onClick={() => setOpen(true)}>Add enrolment</Button>
      <Dialog
        open={open}
        onOpenChange={(next) => (next ? setOpen(true) : close())}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Add someone to this class</DialogTitle>
          </DialogHeader>

          {person ? (
            <p className="text-sm">
              <span className="font-semibold">{person.fullName}</span>{" "}
              <button
                type="button"
                className="text-blue-ink underline"
                onClick={() => setPerson(null)}
              >
                Change
              </button>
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
                setPerson(p as PersonListItem);
                setFresh(null);
                setAlready(null);
              }}
            />
          ) : (
            <PersonSearch
              onPick={setPerson}
              onAddNew={
                canAddPerson
                  ? (typed) => setFresh(startingFrom(typed))
                  : undefined
              }
            />
          )}

          <label className="text-sm">
            Status
            <select
              className="border-line-strong bg-surface-sunken text-ink focus-visible:outline-focus-ring mt-1 w-full rounded-md border p-2 focus-visible:outline-2 focus-visible:outline-offset-2"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              {STATUSES.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>

          <label className="text-sm">
            Who is paying
            <select
              className="border-line-strong bg-surface-sunken text-ink focus-visible:outline-focus-ring mt-1 w-full rounded-md border p-2 focus-visible:outline-2 focus-visible:outline-offset-2"
              value={payerType}
              onChange={(e) => setPayerType(e.target.value)}
            >
              <option value="self">The student</option>
              <option value="company">Their company</option>
            </select>
          </label>

          <p className="text-ink-muted text-xs">
            The price comes from the class. A held seat expires on its own if no
            payment arrives.
          </p>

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
              disabled={(!person && !fresh?.fullName.trim()) || saving}
              onClick={save}
            >
              {saving ? "Saving…" : "Add enrolment"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Toast message={done} onDismiss={() => setDone(null)} />
    </>
  );
}
