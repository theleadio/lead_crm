"use client";

import { useEffect, useState } from "react";
import { DateField } from "@/components/date-field";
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
import { hrdcEmail, type HrdcEmailFields } from "@/lib/deals/hrdc-email";
import type { HrdcEmailDraft } from "@/lib/deals/hrdc-send";
import { tooCloseToClass } from "@/lib/deals/hrdc-submit-by";
import { formatDate } from "@/lib/format/date";

// The HRDC grant email: two wordings, changeable fields, a message staff can
// edit in place, and the exact text shown before it goes. Mounted only while open, so each opening starts from
// the deal as it is now.
export function HrdcEmailDialog({
  dealId,
  version,
  onClose,
  onSent,
}: {
  dealId: string;
  version: number;
  onClose: () => void;
  onSent: () => void;
}) {
  const [draft, setDraft] = useState<HrdcEmailDraft | null>(null);
  const [fields, setFields] = useState<HrdcEmailFields | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    let ignore = false;
    fetch(`/api/deals/${dealId}/hrdc-email`)
      .then(async (res) => {
        const body = await res.json();
        if (ignore) return;
        if (!res.ok) throw new Error(body.error?.message);
        setDraft(body);
        setFields(body.fields);
      })
      .catch((e: Error) => {
        if (!ignore) setError(e.message || "Couldn't prepare the email.");
      });
    return () => {
      ignore = true;
    };
  }, [dealId]);

  async function send() {
    setSending(true);
    setError(null);
    try {
      const res = await fetch(`/api/deals/${dealId}/hrdc-email`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...versionHeaders(version),
        },
        body: JSON.stringify(fields),
      });
      if (!res.ok) {
        const e = (await res.json().catch(() => null))?.error;
        setError(
          Object.values(e?.fields ?? {})[0]?.toString() ??
            e?.message ??
            "Couldn't send the email.",
        );
        return;
      }
      onSent();
    } catch {
      setError("Couldn't send — check your connection, then press Send again.");
    } finally {
      setSending(false);
    }
  }

  const set = (patch: Partial<HrdcEmailFields>) =>
    setFields((f) => f && { ...f, ...patch });
  const mail =
    fields && hrdcEmail(fields, draft?.quotationLink, draft?.userGuide);
  // The fields fill in the message, so they rest once it is edited by hand.
  const edited = fields !== null && fields.message !== null;

  return (
    <Dialog open onOpenChange={(open) => !open && !sending && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>HRDC grant email</DialogTitle>
          <DialogDescription>
            {draft?.quotationLink
              ? `To ${draft.to ?? "the contact"}, with the brochure${draft.userGuide ? " and the user guide" : ""} attached and a link to the quotation.`
              : draft?.to
                ? `To ${draft.to}, with the quotation${draft.userGuide ? ", the brochure and the user guide" : " and the brochure"} attached.`
                : "The quotation and the brochure go with it."}
            {draft &&
              !draft.userGuide &&
              " This course has no user guide yet, so none is attached."}
          </DialogDescription>
        </DialogHeader>

        {!draft && !error && (
          <p className="text-ink-muted text-sm">Preparing the email…</p>
        )}
        {draft && draft.missing.length > 0 && (
          <div className="bg-danger-soft text-danger rounded-md p-3 text-sm">
            <p>Add these before sending:</p>
            <ul className="list-disc pl-5">
              {draft.missing.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
          </div>
        )}

        {fields && mail && draft && (
          <>
            <fieldset disabled={edited} className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <TextField
                  label="Name"
                  value={fields.name}
                  onChange={(name) => set({ name })}
                />
                <label className="text-sm" htmlFor="hrdc-submit-by">
                  Submit by
                  <DateField
                    id="hrdc-submit-by"
                    value={fields.submitBy}
                    onChange={(submitBy) => set({ submitBy })}
                  />
                </label>
                <label className="text-sm" htmlFor="hrdc-training-date">
                  First training day (in the subject)
                  <DateField
                    id="hrdc-training-date"
                    value={fields.trainingDate}
                    onChange={(trainingDate) =>
                      set({
                        trainingDate,
                        // A last day now before the first one is dropped.
                        ...(fields.trainingEnd < trainingDate || !trainingDate
                          ? { trainingEnd: "" }
                          : {}),
                      })
                    }
                  />
                </label>
                <label className="text-sm" htmlFor="hrdc-training-end">
                  Last training day (blank if one day)
                  <DateField
                    id="hrdc-training-end"
                    value={fields.trainingEnd}
                    onChange={(trainingEnd) => set({ trainingEnd })}
                  />
                </label>
                <TextField
                  label="Programme"
                  value={fields.programme}
                  onChange={(programme) => set({ programme })}
                />
                <TextField
                  label="HRD Corp course code"
                  value={fields.programmeCode}
                  onChange={(programmeCode) => set({ programmeCode })}
                />
              </div>
              <TextField
                label="Participants (names only, may be left blank)"
                value={fields.participants}
                onChange={(participants) => set({ participants })}
              />
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={fields.claudeNote}
                  onChange={(e) => set({ claudeNote: e.target.checked })}
                />
                Include the Claude Pro paragraph
              </label>
            </fieldset>
            {fields.submitBy &&
              tooCloseToClass(fields.submitBy, fields.trainingDate || null) && (
                <p role="status" className="text-warning text-sm">
                  The class starts {formatDate(fields.trainingDate)}. That
                  leaves less than 3 days for HRDC to approve.
                </p>
              )}
            <div className="space-y-1 text-sm">
              <div className="flex min-h-9 items-center gap-3">
                <label htmlFor="hrdc-subject">Subject</label>
                {fields.subject !== null && (
                  <Button
                    type="button"
                    variant="outline"
                    className="ml-auto"
                    disabled={sending}
                    onClick={() => set({ subject: null })}
                  >
                    Undo my subject
                  </Button>
                )}
              </div>
              <Input
                id="hrdc-subject"
                aria-describedby="hrdc-subject-hint"
                maxLength={300}
                disabled={sending}
                value={mail.subject}
                onChange={(e) => {
                  const typed = e.target.value;
                  const standard = hrdcEmail({ ...fields, subject: null });
                  set({ subject: typed === standard.subject ? null : typed });
                }}
              />
              <p id="hrdc-subject-hint" className="text-ink-muted text-xs">
                {fields.subject === null
                  ? "Filled in from the programme and the training days. You can edit it."
                  : "Edited, for this email only. The programme and the days above no longer change it."}
              </p>
            </div>
            <div className="space-y-1 text-sm">
              <div className="flex flex-wrap items-center gap-3">
                <label htmlFor="hrdc-message">Message</label>
                <select
                  aria-label="Ask the company for"
                  value={fields.ask}
                  disabled={edited || sending}
                  onChange={(e) =>
                    set({ ask: e.target.value as HrdcEmailFields["ask"] })
                  }
                  className="border-line-strong bg-surface-sunken text-ink focus-visible:outline-focus-ring ml-auto h-9 rounded-md border px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50"
                >
                  <option value="grant_id">Ask for Grant ID only</option>
                  <option value="details">
                    Ask for Grant ID and participant details
                  </option>
                </select>
                {edited && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={sending}
                    onClick={() => set({ message: null })}
                  >
                    Undo my edits
                  </Button>
                )}
              </div>
              <textarea
                id="hrdc-message"
                aria-describedby="hrdc-message-hint"
                rows={18}
                maxLength={10000}
                disabled={sending}
                value={fields.message ?? mail.text}
                onChange={(e) => {
                  const typed = e.target.value;
                  const standard = hrdcEmail(
                    { ...fields, message: null },
                    draft.quotationLink,
                    draft.userGuide,
                  ).text;
                  set({ message: typed === standard ? null : typed });
                }}
                className="border-line-strong bg-surface-sunken text-ink focus-visible:outline-focus-ring w-full rounded-md border p-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2"
              />
              <p id="hrdc-message-hint" className="text-ink-muted text-xs">
                {edited
                  ? "Edited, for this email only. To change the fields above or the list, press Undo my edits first."
                  : "Click in the message to edit it."}{" "}
                Leave IC and passport numbers out.
              </p>
            </div>
            <div className="space-y-1 text-sm">
              <p>Preview: what the customer sees</p>
              {/* Sandboxed, on white as in a mailbox: nothing in it can run. */}
              <iframe
                title="Preview of the email"
                sandbox=""
                srcDoc={`<body style="margin:16px;background:#fff;color:#222;font:14px/1.5 Arial,sans-serif">${mail.html}</body>`}
                className="border-line-strong h-80 w-full rounded-md border bg-white"
              />
            </div>
          </>
        )}

        {error && (
          <p role="alert" className="text-danger text-sm">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={sending} onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={sending || !fields || Boolean(draft?.missing.length)}
            onClick={send}
          >
            {sending ? "Sending…" : "Send email"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function TextField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="text-sm">
      {label}
      <Input value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}
