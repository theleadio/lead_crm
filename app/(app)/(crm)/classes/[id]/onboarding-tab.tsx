"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Panel } from "@/components/detail-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { Onboarding, Recipient } from "@/lib/classes/onboarding";
import { problems, render } from "@/lib/classes/onboarding-text";
import { formatDateTime } from "@/lib/format/date";

const STATE: Record<
  Recipient["state"],
  { label: string; variant: "success" | "default" | "warning" | "secondary" }
> = {
  ready: { label: "Not sent", variant: "default" },
  sent: { label: "Sent", variant: "success" },
  unsure: { label: "Not confirmed, check Resend", variant: "warning" },
  failed: { label: "Failed", variant: "warning" },
  bounced: { label: "Bounced: check the address", variant: "warning" },
  no_email: { label: "No email address", variant: "warning" },
  same_email: { label: "Already emailed for this class", variant: "secondary" },
};

const people = (n: number) => `${n} ${n === 1 ? "student" : "students"}`;

// The class's onboarding email: the wording on the left, the email as it will
// arrive on the right, and who has had it below. Nothing is sent without a
// press of Send and its confirmation.
export function OnboardingTab({
  classId,
  data,
  canSwitch,
}: {
  classId: string;
  data: Onboarding | null;
  canSwitch: boolean;
}) {
  if (!data)
    return (
      <Panel title="Onboarding email">
        <p className="text-ink-muted text-sm">
          The database update for onboarding emails (048) hasn&apos;t been run
          yet.
        </p>
      </Panel>
    );
  return <Editor classId={classId} data={data} canSwitch={canSwitch} />;
}

function Editor({
  classId,
  data,
  canSwitch,
}: {
  classId: string;
  data: Onboarding;
  canSwitch: boolean;
}) {
  const router = useRouter();
  const [subject, setSubject] = useState(data.wording.subject);
  const [body, setBody] = useState(data.wording.body);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  const wording = { subject, body };
  const wrong = problems(wording, data.facts, data.lang);
  const waiting = data.recipients.filter(
    (r) => r.state === "ready" || r.state === "failed",
  );
  const preview = render(
    wording,
    data.facts,
    data.lang,
    data.recipients[0]?.name ?? null,
    data.recipients[0]?.email ?? null,
  );
  // The server trims the subject; the textarea and it must match what's saved.
  const unsaved =
    !data.saved ||
    subject.trim() !== data.wording.subject.trim() ||
    body !== data.wording.body;

  async function post(payload: object): Promise<Record<string, unknown>> {
    const res = await fetch(
      `/api/classes/${encodeURIComponent(classId)}/onboarding`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      },
    );
    const json = await res.json().catch(() => null);
    if (!res.ok)
      throw new Error(json?.error?.message ?? "That didn't work. Try again.");
    return json;
  }

  async function run(
    payload: object,
    say: (r: Record<string, unknown>) => string,
  ) {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      setDone(say(await post(payload)));
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Check your connection.");
    } finally {
      setBusy(false);
    }
  }

  async function send(): Promise<string | void> {
    try {
      const r = await post({
        action: "send",
        ...wording,
        enrolmentIds: waiting.map((w) => w.enrolmentId),
      });
      setConfirming(false);
      setError(null);
      setDone(
        [
          `Sent to ${people(r.sent as number)}.`,
          r.failed ? `${people(r.failed as number)} failed.` : "",
          r.unsure
            ? `${people(r.unsure as number)} not confirmed: check Resend before anything else.`
            : "",
        ]
          .filter(Boolean)
          .join(" "),
      );
      router.refresh();
    } catch (e) {
      return e instanceof Error ? e.message : "Check your connection.";
    }
  }

  const blocked =
    data.closed ??
    (data.on
      ? (wrong[0] ??
        (unsaved ? "Save the wording for this class first." : null))
      : null);
  const input =
    "border-line bg-surface mt-1 w-full rounded-md border px-3 py-2 text-sm";

  return (
    <div
      role="tabpanel"
      id="panel-onboarding"
      aria-labelledby="tab-onboarding"
      className="space-y-4"
    >
      <Panel title="Sending">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <Badge variant={data.on ? "success" : "warning"}>
            {data.on ? "On" : "Off"}
          </Badge>
          <span className="text-ink-muted">
            {data.on
              ? "Emails go only when someone presses Send."
              : "Nothing can go to students. A test to yourself still works."}
          </span>
          {canSwitch && (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() =>
                run({ action: "switch", on: !data.on }, () =>
                  data.on ? "Switched off." : "Switched on for every class.",
                )
              }
            >
              {data.on ? "Switch off" : "Switch on"}
            </Button>
          )}
        </div>
      </Panel>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title={data.lang === "zh" ? "Wording (Chinese)" : "Wording"}>
          {!data.saved && (
            <p className="text-ink-muted mb-3 text-sm">
              {data.copiedFrom
                ? `Copied from the class of ${data.copiedFrom}. Check the date, links and WhatsApp group, then save.`
                : "Starting wording. Fill in the parts in [[ ]], or paste a designed email (HTML) over the message, then save."}
            </p>
          )}
          <label className="block text-sm font-medium">
            Subject
            <input
              className={input}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
            />
          </label>
          <label className="mt-3 block text-sm font-medium">
            Message
            <textarea
              className={`${input} min-h-96 font-mono`}
              value={body}
              onChange={(e) => setBody(e.target.value)}
            />
          </label>
          <p className="text-ink-muted mt-2 text-xs">
            {
              "{{name}} {{email}} {{course}} {{date}} {{time}} {{venue}} {{link}}"
            }{" "}
            are filled in for each student. In plain writing, start a line with
            # for a heading or - for a bullet. Pasted HTML is sent as designed.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={busy}
              onClick={() =>
                run({ action: "save", ...wording }, () => "Wording saved.")
              }
            >
              Save wording
            </Button>
            <Button
              variant="outline"
              disabled={busy || wrong.length > 0}
              onClick={() =>
                run(
                  { action: "test", ...wording },
                  (r) => `Test sent to ${r.to}.`,
                )
              }
            >
              Send a test to me
            </Button>
          </div>
          {wrong.map((w) => (
            <p key={w} className="text-danger mt-2 text-sm">
              {w}
            </p>
          ))}
        </Panel>

        <Panel title="Preview">
          <p className="mb-2 text-sm font-medium">{preview.subject}</p>
          <iframe
            title="Email preview"
            sandbox=""
            srcDoc={preview.html}
            className="border-line h-[34rem] w-full rounded-md border bg-white"
          />
        </Panel>
      </div>

      <Panel title={`Confirmed students (${data.recipients.length})`}>
        {data.unconfirmed > 0 && (
          <p className="text-ink-muted mb-3 text-sm">
            {data.unconfirmed === 1
              ? "1 seat isn't confirmed yet and is left out."
              : `${data.unconfirmed} seats aren't confirmed yet and are left out.`}
          </p>
        )}
        <ul className="divide-line divide-y text-sm">
          {data.recipients.map((r) => (
            <li
              key={r.enrolmentId}
              className="flex flex-wrap items-center justify-between gap-2 py-2"
            >
              <span>
                <span className="font-medium">{r.name}</span>{" "}
                <span className="text-ink-muted">{r.email}</span>
              </span>
              <span className="flex items-center gap-2">
                {r.at && r.state !== "ready" && (
                  <span className="text-ink-muted">{formatDateTime(r.at)}</span>
                )}
                {r.state === "failed" && r.error && (
                  <span className="text-danger">{r.error}</span>
                )}
                <Badge variant={STATE[r.state].variant}>
                  {STATE[r.state].label}
                </Badge>
              </span>
            </li>
          ))}
        </ul>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button
            disabled={busy || !data.on || Boolean(blocked) || !waiting.length}
            onClick={() => setConfirming(true)}
          >
            Send to {people(waiting.length)}
          </Button>
          {blocked && <span className="text-ink-muted text-sm">{blocked}</span>}
        </div>
        {error && (
          <p role="alert" className="text-danger mt-2 text-sm">
            {error}
          </p>
        )}
        {done && (
          <p role="status" className="text-success mt-2 text-sm">
            {done}
          </p>
        )}
      </Panel>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Email ${people(waiting.length)}?`}
        body={
          <p>
            &ldquo;{preview.subject}&rdquo; goes to everyone marked Not sent or
            Failed. It can&apos;t be called back.
          </p>
        }
        confirmLabel="Send"
        tone="primary"
        onConfirm={send}
      />
    </div>
  );
}
