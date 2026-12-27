import { NoAccess } from "../../ui";
import { TagPicker } from "./tag-picker";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/sales/auth/current-user";
import { cleanBody } from "@/lib/sales/email/campaign";
import {
  audienceSample,
  audienceSize,
  campaignEngagement,
  canEditEmail,
  getCampaign,
  listTags,
} from "@/lib/sales/email/marketing";
import { listMedia } from "@/lib/sales/social/social";
import { toMytInput } from "@/lib/sales/social/planner";
import { MIN_SCHEDULE_AHEAD_MS } from "@/lib/sales/email/marketing";
import { button, field, myt } from "../../ui";
import {
  duplicateAction,
  saveCampaignAction,
  sendCampaignAction,
  unscheduleAction,
} from "../actions";
import { ResultNote, StatusBadge } from "../shared";
import { EmailEditor } from "./editor";

// One campaign: its words and audience while it is a draft, when it goes
// while scheduled, then what the send did. Only a draft can be changed; any
// campaign can be copied into a new draft.
export default async function CampaignPage({
  params,
  searchParams,
}: PageProps<"/email/[id]">) {
  const user = await getCurrentUser();
  if (!user) redirect("/sign-in");
  if (!canEditEmail(user.role)) return <NoAccess />;
  const { id } = await params;
  const c = await getCampaign(id);
  if (!c) notFound();
  const q = await searchParams;
  const result = Array.isArray(q.result) ? q.result[0] : q.result;

  return (
    <section className={c.status === "draft" ? "w-full" : "max-w-3xl"}>
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/email" className="text-ink-muted text-sm underline">
          Email marketing
        </Link>
        {c.status === "draft" && <StatusBadge status={c.status} />}
        <form action={duplicateAction} className="ml-auto">
          <input type="hidden" name="id" value={c.id} />
          <button
            type="submit"
            className="border-line hover:bg-surface-muted cursor-pointer rounded-lg border px-3 py-1.5 text-sm"
          >
            Duplicate
          </button>
        </form>
      </div>
      {c.status !== "draft" && (
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold">{c.name}</h1>
          <StatusBadge status={c.status} />
        </div>
      )}
      <ResultNote code={result} />
      {c.note && c.status === "draft" && (
        <p
          role="alert"
          className="border-danger/40 bg-danger/5 text-danger mt-4 rounded-xl border px-4 py-3 text-sm"
        >
          {c.note}
        </p>
      )}
      {c.status === "draft" ? (
        <Draft c={c} />
      ) : c.status === "scheduled" ? (
        <Scheduled c={c} />
      ) : (
        <Sent c={c} />
      )}
    </section>
  );
}

async function Draft({
  c,
}: {
  c: NonNullable<Awaited<ReturnType<typeof getCampaign>>>;
}) {
  const audience = { tagIds: c.tagIds, language: c.language };
  const [tags, size, sample, media] = await Promise.all([
    listTags(),
    audienceSize(audience),
    audienceSample(audience),
    listMedia(),
  ]);
  const now = new Date();
  const earliest = toMytInput(new Date(now.getTime() + MIN_SCHEDULE_AHEAD_MS));
  return (
    <>
      <form action={saveCampaignAction} className="mt-4 space-y-6">
        <input type="hidden" name="id" value={c.id} />
        <EmailEditor
          initialBlocks={c.blocks}
          initialHtml={c.bodyHtml}
          nameInit={c.name}
          subjectInit={c.subject}
          preheaderInit={c.preheader}
          canSaveTemplate={!!c.blocks}
          library={media.map((m) => ({ id: m.id, url: m.url, name: m.name }))}
        />
        <div className="border-line max-w-3xl rounded-2xl border p-4">
          <h2 className="font-medium">Audience</h2>
          <p className="text-ink-muted mt-0.5 text-sm">
            Saved with the Save button at the top of the editor.
          </p>
          <div className="mt-3 space-y-4">
            <label className="block text-sm">
              <span className="font-medium">Language</span>
              <select
                name="language"
                defaultValue={c.language ?? ""}
                className={`${field} mt-1 w-full`}
              >
                <option value="">
                  Everyone (each person&apos;s own language)
                </option>
                <option value="en">English only</option>
                <option value="zh">Chinese only</option>
              </select>
            </label>
            <fieldset className="text-sm">
              <legend className="font-medium">
                Only people tagged (any of)
              </legend>
              <p className="text-ink-muted">
                Leave all unticked to include everyone who agreed.
              </p>
              <TagPicker tags={tags} selected={c.tagIds} />
            </fieldset>
            <button type="submit" className={button}>
              Save
            </button>
          </div>
        </div>
      </form>

      <div className="border-line mt-6 max-w-3xl rounded-2xl border p-4">
        <h2 className="font-medium">Who gets it</h2>
        <p className="mt-1 text-2xl font-semibold">
          {size.toLocaleString("en-MY")}
          <span className="text-ink-muted text-sm font-normal">
            {" "}
            people (saved filters, with email consent)
          </span>
        </p>
        {sample.length > 0 && (
          <p className="text-ink-muted mt-1 text-sm">
            For example: {sample.map((s) => s.name ?? "(no name)").join(", ")}
          </p>
        )}
        <p className="text-ink-muted mt-1 text-sm">
          Save first: sending uses the saved email, not unsaved changes above.
        </p>
        <form action={sendCampaignAction} className="mt-4 space-y-3">
          <input type="hidden" name="id" value={c.id} />
          <fieldset className="space-y-2 text-sm">
            <legend className="font-medium">When</legend>
            <label className="flex items-center gap-2">
              <input type="radio" name="when" value="now" defaultChecked />
              Now
            </label>
            <label className="flex flex-wrap items-center gap-2">
              <input type="radio" name="when" value="later" />
              Later, at
              <input
                type="datetime-local"
                name="at"
                min={earliest}
                aria-label="Send at (Malaysia time)"
                className={field}
              />
              <span className="text-ink-muted">Malaysia time</span>
            </label>
            <p className="text-ink-muted">
              A scheduled campaign goes to whoever matches and has consent at
              that time, so the number can change.
            </p>
          </fieldset>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="confirm" required className="mt-1" />
            <span>
              I have read the email and sent myself a test. Send it to the{" "}
              {size.toLocaleString("en-MY")} people above (now or at the time I
              picked). Once it starts sending, it can&apos;t be undone.
            </span>
          </label>
          <button type="submit" className={button} disabled={size === 0}>
            Send or schedule
          </button>
          {size === 0 && (
            <p className="text-ink-muted text-sm">
              No one matches yet, so there is nothing to send.
            </p>
          )}
        </form>
      </div>
    </>
  );
}

async function Scheduled({
  c,
}: {
  c: NonNullable<Awaited<ReturnType<typeof getCampaign>>>;
}) {
  const size = await audienceSize({ tagIds: c.tagIds, language: c.language });
  return (
    <>
      <div className="border-line mt-6 rounded-2xl border p-4">
        <p className="text-ink-muted text-sm">Goes out</p>
        <p className="mt-1 text-2xl font-semibold">
          {c.scheduledAt ? myt(c.scheduledAt) : "—"}
        </p>
        <p className="text-ink-muted mt-1 text-sm">
          Malaysia time, within about 5 minutes. {size.toLocaleString("en-MY")}{" "}
          people match today; the final number is worked out when it goes.
        </p>
        <form action={unscheduleAction} className="mt-4">
          <input type="hidden" name="id" value={c.id} />
          <button
            type="submit"
            className="border-line hover:bg-surface-muted cursor-pointer rounded-lg border px-4 py-2 text-sm font-medium"
          >
            Cancel schedule and edit
          </button>
        </form>
      </div>
      <p className="text-ink-muted mt-4 text-sm">Subject: {c.subject}</p>
      <h2 className="mt-6 font-medium">The email</h2>
      <div
        className="border-line mt-2 rounded-2xl border p-4"
        dangerouslySetInnerHTML={{ __html: cleanBody(c.bodyHtml) }}
      />
    </>
  );
}

const pct = (part: number, whole: number) =>
  whole > 0 ? `${Math.round((part / whole) * 100)}%` : "—";

async function Sent({
  c,
}: {
  c: NonNullable<Awaited<ReturnType<typeof getCampaign>>>;
}) {
  const n = c.counts;
  const e = await campaignEngagement(c.id);
  // Open and click tracking only covers emails sent after it was switched on.
  const opensTracked = e.opened > 0 || e.clicked > 0;
  return (
    <>
      <p className="text-ink-muted mt-2 text-sm">
        Subject: {c.subject}
        {c.queuedAt ? ` · queued ${myt(c.queuedAt)}` : ""}
        {c.sentAt ? ` · finished ${myt(c.sentAt)}` : ""}
      </p>
      <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {(
          [
            ["Sent", n.sent],
            ["Waiting", n.queued],
            ["Skipped (unsubscribed)", n.skipped],
            ["Failed", n.failed],
          ] as const
        ).map(([label, v]) => (
          <div key={label} className="border-line rounded-2xl border p-4">
            <p className="text-ink-muted text-sm">{label}</p>
            <p className="mt-1 text-2xl font-semibold">
              {v.toLocaleString("en-MY")}
            </p>
          </div>
        ))}
      </div>
      <h2 className="mt-8 font-medium">What happened to it</h2>
      {e.tracked === 0 ? (
        <p className="text-ink-muted mt-2 text-sm">
          No delivery details for this campaign. They are kept for emails sent
          after email stats were added.
        </p>
      ) : (
        <>
          <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {(
              [
                ["Delivered", e.delivered, pct(e.delivered, n.sent)],
                ["Opened", e.opened, pct(e.opened, e.delivered)],
                ["Clicked a link", e.clicked, pct(e.clicked, e.delivered)],
                ["Bounced", e.bounced, pct(e.bounced, n.sent)],
              ] as const
            ).map(([label, v, share]) => (
              <div key={label} className="border-line rounded-2xl border p-4">
                <p className="text-ink-muted text-sm">{label}</p>
                <p className="mt-1 text-2xl font-semibold">
                  {v.toLocaleString("en-MY")}
                  <span className="text-ink-muted ml-2 text-sm font-normal">
                    {share}
                  </span>
                </p>
              </div>
            ))}
          </div>
          <p className="text-ink-muted mt-2 text-sm">
            People, not events: someone who opens twice counts once.
            {e.complained > 0 ? ` ${e.complained} marked it as spam.` : ""}
            {!opensTracked
              ? " No opens or clicks yet. Mail apps that hide opens (Apple Mail privacy) also never report them, so the real number is higher."
              : ""}
          </p>
          {e.links.length > 0 && (
            <table className="mt-4 w-full text-left text-sm">
              <thead className="text-ink-muted">
                <tr>
                  <th className="py-1 font-normal">Link</th>
                  <th className="py-1 text-right font-normal">People</th>
                  <th className="py-1 text-right font-normal">Clicks</th>
                </tr>
              </thead>
              <tbody>
                {e.links.map((l) => (
                  <tr key={l.url} className="border-line border-t">
                    <td className="max-w-md truncate py-1.5">{l.url}</td>
                    <td className="py-1.5 text-right">{l.people}</td>
                    <td className="py-1.5 text-right">{l.clicks}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
      <h2 className="mt-8 font-medium">The email</h2>
      {/* Sanitised again on the way out: stored HTML is never trusted raw. */}
      <div
        className="border-line mt-2 rounded-2xl border p-4"
        dangerouslySetInnerHTML={{ __html: cleanBody(c.bodyHtml) }}
      />
    </>
  );
}
