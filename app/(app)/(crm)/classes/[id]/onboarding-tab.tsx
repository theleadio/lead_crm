"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Panel } from "@/components/detail-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { Onboarding, Recipient } from "@/lib/classes/onboarding";
import { problems, render, starter } from "@/lib/classes/onboarding-text";
import { confirmation } from "@/lib/classes/onboarding-design";
import { formatDate, formatDateTime } from "@/lib/format/date";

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

// What Resend has reported since, for a sent email.
const SEEN = {
  delivered: "Delivered",
  opened: "Opened",
  clicked: "Clicked",
} as const;

// Those with a tick box. The first two start ticked.
const unsent = (r: Recipient) => r.state === "ready" || r.state === "failed";
const canTick = (r: Recipient) =>
  unsent(r) ||
  ((r.state === "sent" || r.state === "same_email") && r.email !== null);
const notOpened = (r: Recipient) =>
  r.state === "sent" && r.seen === "delivered" && r.email !== null;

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
  // Which of the two emails is in the editor. Each keeps its own unsaved text.
  const [slot, setSlot] = useState<"first" | "second">("first");
  const [drafts, setDrafts] = useState({
    first: data.wording,
    second: data.auto?.second ?? starter(data.lang, data.facts.mode, "second"),
  });
  const { subject, body } = drafts[slot];
  const setSubject = (subject: string) =>
    setDrafts((d) => ({ ...d, [slot]: { ...d[slot], subject } }));
  const setBody = (body: string) =>
    setDrafts((d) => ({ ...d, [slot]: { ...d[slot], body } }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  // Everyone still to be sent to starts ticked, everyone who has it starts
  // unticked; this holds only what staff changed. Kept on this screen only.
  const [picked, setPicked] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [search, setSearch] = useState("");

  const wording = { subject, body };
  const wrong = problems(wording, data.facts, data.lang);
  const tickable = data.recipients.filter(canTick);
  const ticked = (r: Recipient) => picked.get(r.enrolmentId) ?? unsent(r);
  const chosen = tickable.filter(ticked);
  const again = chosen.filter((r) => !unsent(r));
  // Still to be sent to, and not ticked.
  const left = tickable.filter((r) => unsent(r) && !ticked(r)).length;
  const find = search.trim().toLowerCase();
  const shown = find
    ? data.recipients.filter((r) =>
        `${r.name} ${r.email ?? ""}`.toLowerCase().includes(find),
      )
    : data.recipients;
  const toRemind = data.recipients.filter((r) => r.remindable).length;
  const pick = (want: (r: Recipient) => boolean) =>
    setPicked(new Map(tickable.map((r) => [r.enrolmentId, want(r)])));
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
    drafts.first.subject.trim() !== data.wording.subject.trim() ||
    drafts.first.body !== data.wording.body;
  const [links, setLinks] = useState({
    whatsapp: data.facts.whatsapp ?? "",
    portal: data.facts.portal ?? "",
  });
  const whatsapp = data.recipients.filter((r) => r.whatsapp);
  const receipt = confirmation(data.facts, data.late ? "soon" : "later");
  const receiptPreview = render(
    receipt,
    data.facts,
    data.lang,
    data.recipients[0]?.name ?? null,
  );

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
        ...drafts.first,
        enrolmentIds: chosen.map((r) => r.enrolmentId),
        again: Object.fromEntries(again.map((r) => [r.enrolmentId, r.round])),
      });
      setConfirming(false);
      // So a second press can't send to the same people by accident.
      setPicked(new Map());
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

  // Send always sends the first email, whichever one the editor shows.
  const blocked =
    data.closed ??
    (data.on
      ? (problems(drafts.first, data.facts, data.lang)[0] ??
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
      <Panel title="Confirmation email (all classes)">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <Badge variant={data.confirmation ? "success" : "warning"}>
            {data.confirmation ? "On" : "Off"}
          </Badge>
          <span className="text-ink-muted">
            {data.confirmation
              ? `Goes by itself when a seat is confirmed, since ${formatDateTime(data.confirmation)}.`
              : "A short “your seat is confirmed” email. Nothing to write."}
          </span>
          {canSwitch && (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() =>
                run({ action: "confirmation", on: !data.confirmation }, () =>
                  data.confirmation
                    ? "Confirmation email switched off."
                    : "Confirmation email switched on for every class.",
                )
              }
            >
              {data.confirmation ? "Switch off" : "Switch on"}
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() =>
              run(
                { action: "test", ...receipt },
                (r) => `Test sent to ${r.to}.`,
              )
            }
          >
            Send a test to me
          </Button>
        </div>
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer font-medium">
            See it for this class
          </summary>
          <p className="my-2">{receiptPreview.subject}</p>
          <iframe
            title="Confirmation preview"
            sandbox=""
            srcDoc={receiptPreview.html}
            className="border-line h-[34rem] w-full max-w-2xl rounded-md border bg-white"
          />
        </details>
      </Panel>

      <Panel title="Class links">
        <div className="grid gap-3 md:grid-cols-2">
          {(
            [
              ["whatsapp", "WhatsApp group link"],
              ["portal", "Learning Portal link"],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="block text-sm font-medium">
              {label}
              <input
                type="url"
                className={input}
                placeholder="https://"
                value={links[key]}
                onChange={(e) =>
                  setLinks((l) => ({ ...l, [key]: e.target.value }))
                }
              />
            </label>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() =>
              run({ action: "links", ...links }, () => "Links saved.")
            }
          >
            Save links
          </Button>
          <span className="text-ink-muted">
            The emails for this class fill them in.
          </span>
        </div>
      </Panel>

      <Panel title="Sending">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <Badge variant={data.on ? "success" : "warning"}>
            {data.on ? "On" : "Off"}
          </Badge>
          <span className="text-ink-muted">
            {data.on
              ? data.auto?.since
                ? "This class also sends by itself (see below)."
                : "Emails go only when someone presses Send."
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

      {data.auto && !data.closed && (
        <Panel title="Automatic emails">
          <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-medium">
            <input
              type="checkbox"
              className="size-4"
              checked={Boolean(data.auto.since)}
              disabled={
                busy || (!data.auto.since && (!canSwitch || !data.auto.second))
              }
              onChange={(e) =>
                run({ action: "auto", on: e.target.checked }, () =>
                  data.auto?.since
                    ? "Automatic emails switched off."
                    : "Automatic emails switched on for this class.",
                )
              }
            />
            Send the onboarding email and reminder by themselves
          </label>
          <p className="text-ink-muted text-sm">
            The onboarding email goes from 10:00 on {formatDate(data.auto.date)}{" "}
            (it can run late that day) to every confirmed seat that hasn&apos;t
            had it. A seat confirmed after that gets it at once. The reminder
            goes from 10:00 the day before to those who had the onboarding email
            before that day.
            {data.auto.since && ` On since ${formatDateTime(data.auto.since)}.`}
            {!data.auto.second && " Save both emails first."}
            {!data.auto.since && !canSwitch && " A super admin switches it on."}
            {data.auto.since && !data.on && " Sending is off, so nothing goes."}
          </p>
        </Panel>
      )}

      {whatsapp.length > 0 && (
        <Panel title={`To WhatsApp (${whatsapp.length})`}>
          <p className="text-ink-muted mb-2 text-sm">
            Email may not have reached them, or neither email shows as opened
            (which doesn&apos;t prove they didn&apos;t read it). Nothing is sent
            to them by WhatsApp.
          </p>
          <ul className="divide-line divide-y text-sm">
            {whatsapp.map((r) => (
              <li
                key={r.enrolmentId}
                className="flex min-h-11 flex-wrap items-center justify-between gap-2"
              >
                <Link
                  href={`/people/${r.personId}`}
                  target="_blank"
                  className="font-medium underline-offset-4 hover:underline"
                >
                  {r.name}
                </Link>
                <span className="text-ink-muted">
                  {r.phone ?? "No phone number"}
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      {data.reminder && !data.closed && !data.auto?.since && (
        <Panel title="Automatic reminder">
          <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-medium">
            <input
              type="checkbox"
              className="size-4"
              checked={data.reminder.on}
              disabled={busy || !data.saved}
              onChange={(e) =>
                run({ action: "remind", on: e.target.checked }, () =>
                  data.reminder?.on
                    ? "Reminder switched off."
                    : "Reminder switched on for this class.",
                )
              }
            />
            Remind those who haven&apos;t opened
          </label>
          <p className="text-ink-muted text-sm">
            {data.saved
              ? `Goes once, from 10:00 on ${formatDate(data.reminder.date)} (it can run late that day). It is the saved wording with “${data.lang === "zh" ? "提醒：" : "Reminder: "}” before the subject, to students whose email arrived at least 24 hours earlier and shows no open or click. So far that is ${people(toRemind)}.`
              : "Save the wording for this class first."}
            {data.reminder.on && !data.on && " Sending is off, so it won't go."}
          </p>
        </Panel>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title={data.lang === "zh" ? "Wording (Chinese)" : "Wording"}>
          {data.auto && (
            <div className="mb-3 flex flex-wrap gap-2">
              {(
                [
                  ["first", "1. Onboarding"],
                  ["second", "2. Reminder"],
                ] as const
              ).map(([key, label]) => (
                <Button
                  key={key}
                  size="sm"
                  variant={slot === key ? "default" : "outline"}
                  aria-pressed={slot === key}
                  onClick={() => setSlot(key)}
                >
                  {label}
                </Button>
              ))}
            </div>
          )}
          {slot === "second" && !data.auto?.second && (
            <p className="text-ink-muted mb-3 text-sm">
              Not saved yet.{!data.saved && " Save the first email first."}
            </p>
          )}
          {slot === "first" && !data.saved && (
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
              "{{name}} {{email}} {{course}} {{date}} {{time}} {{venue}} {{link}} {{whatsapp}} {{portal}}"
            }{" "}
            are filled in for each student. In plain writing, start a line with
            # for a heading or - for a bullet. Pasted HTML is sent as designed.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={busy}
              onClick={() =>
                run(
                  { action: "save", slot, ...wording },
                  () => "Wording saved.",
                )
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
        {tickable.length > 0 && (
          <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
            <span className="text-ink-muted" aria-live="polite">
              {chosen.length} ticked
            </span>
            {(
              [
                ["Not sent", unsent],
                ["Not opened", notOpened],
                ["All", () => true],
                ["None", () => false],
              ] as const
            ).map(([label, want]) => (
              <Button
                key={label}
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => pick(want)}
              >
                {label}
              </Button>
            ))}
          </div>
        )}
        <input
          type="search"
          className={`${input} mb-2 max-w-sm`}
          aria-label="Search students"
          placeholder="Search name or email"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <p className="text-ink-muted mb-2 text-xs">
          Names open the person&apos;s page in a new tab. Reload this page after
          changing an email. &ldquo;Opened&rdquo; isn&apos;t exact: some mail
          apps hide or fake it.
        </p>
        <ul className="divide-line divide-y text-sm">
          {shown.map((r) => {
            const needsAddress =
              r.state === "no_email" || r.state === "bounced";
            return (
              <li
                key={r.enrolmentId}
                className="flex flex-wrap items-center justify-between gap-2 py-2"
              >
                <span className="flex min-h-11 min-w-0 items-center">
                  {canTick(r) ? (
                    <label className="flex size-11 shrink-0 cursor-pointer items-center">
                      <input
                        type="checkbox"
                        className="size-4"
                        aria-label={`Send to ${r.name}`}
                        checked={ticked(r)}
                        disabled={busy}
                        onChange={(e) =>
                          setPicked(
                            new Map(picked).set(
                              r.enrolmentId,
                              e.target.checked,
                            ),
                          )
                        }
                      />
                    </label>
                  ) : (
                    // Lined up with the names that have a box.
                    <span className="w-11 shrink-0" />
                  )}
                  <span className="min-w-0 break-words">
                    {/* A new tab, so the ticks and unsaved wording stay. */}
                    <Link
                      href={`/people/${r.personId}`}
                      target="_blank"
                      className="font-medium underline-offset-4 hover:underline"
                    >
                      {r.name}
                    </Link>{" "}
                    <span className="text-ink-muted">{r.email}</span>
                    {needsAddress && (
                      <>
                        {" "}
                        <Link
                          href={`/people/${r.personId}`}
                          target="_blank"
                          className="underline underline-offset-4"
                        >
                          {r.email ? "Fix email" : "Add email"}
                        </Link>
                      </>
                    )}
                  </span>
                </span>
                <span className="flex items-center gap-2 pl-11 sm:pl-0">
                  {r.at && r.state !== "ready" && (
                    <span className="text-ink-muted">
                      {formatDateTime(r.at)}
                    </span>
                  )}
                  {r.reminded && (
                    <span className="text-ink-muted">
                      Reminded {formatDateTime(r.reminded)}
                    </span>
                  )}
                  {r.error && r.state !== "bounced" && (
                    <span className="text-danger">{r.error}</span>
                  )}
                  <Badge variant={STATE[r.state].variant}>
                    {r.seen ? SEEN[r.seen] : STATE[r.state].label}
                  </Badge>
                </span>
              </li>
            );
          })}
        </ul>
        {shown.length === 0 && find && (
          <p className="text-ink-muted py-2 text-sm">No student matches.</p>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button
            disabled={busy || !data.on || Boolean(blocked) || !chosen.length}
            onClick={() => setConfirming(true)}
          >
            Send to {people(chosen.length)}
            {again.length > 0 && ` (${again.length} again)`}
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
        title={`Email ${people(chosen.length)}?`}
        body={
          <p>
            &ldquo;{preview.subject}&rdquo; goes to the ticked students. It
            can&apos;t be called back.
            {again.length > 0 &&
              ` Already emailed, and will get it again: ${again.map((r) => r.name).join(", ")}.`}
            {left > 0 &&
              ` ${people(left)} not ticked: they stay on the list and can be sent to later.`}
          </p>
        }
        confirmLabel="Send"
        tone="primary"
        onConfirm={send}
      />
    </div>
  );
}
