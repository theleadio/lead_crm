import { NoAccess } from "../../ui";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/sales/auth/current-user";
import {
  CHANNEL_LABEL,
  CHANNELS,
  isAuto,
  needsHand,
  isDay,
  dayStart,
  isEditable,
  MAX_BODY,
  MAX_IMAGES,
  mytDay,
  toMytInput,
} from "@/lib/sales/social/planner";
import {
  canUseSocial,
  getPost,
  listMedia,
  type Post,
  type PostChannel,
} from "@/lib/sales/social/social";
import { hasOwnLink } from "@/lib/sales/social/links";
import { signupsForPosts, type PostSignups } from "@/lib/sales/social/signups";
import { field, myt } from "../../ui";
import {
  deletePostAction,
  duplicatePostAction,
  markPostedAction,
  retryAction,
  savePostAction,
} from "../actions";
import { Composer } from "../composer";
import {
  BioLink,
  HandKit,
  LateNote,
  ResultNote,
  signupsText,
  StateBadge,
  statsText,
} from "../shared";
import { SubmitButton } from "../submit-button";

// One post: while nothing of it has gone out, its words, images, channels
// and time; then, per channel, what happened.
export default async function PostPage({
  params,
  searchParams,
}: PageProps<"/social/[id]">) {
  const user = await getCurrentUser();
  if (!user) redirect("/sign-in");
  if (!canUseSocial(user.role)) return <NoAccess />;
  const { id } = await params;
  const q = await searchParams;
  const one = (v: string | string[] | undefined) =>
    Array.isArray(v) ? v[0] : v;
  // "new": the empty form. Nothing exists until it is saved.
  const day = one(q.day);
  const startAt =
    id === "new" && day && isDay(day)
      ? new Date(dayStart(day).getTime() + 10 * 60 * 60 * 1000)
      : null;
  const p: Post | null =
    id === "new"
      ? {
          id: "new",
          body: "",
          link: null,
          mediaIds: [],
          media: [],
          scheduledAt: startAt && startAt > new Date() ? startAt : null,
          status: "draft",
          createdAt: new Date(),
          channels: [],
          state: "draft",
        }
      : await getPost(id);
  if (!p) notFound();
  const editable = isEditable(p.channels);
  const signups =
    p.status === "scheduled"
      ? ((await signupsForPosts([p])).get(p.id) ?? null)
      : null;
  const back = p.scheduledAt
    ? `/social?view=month&d=${mytDay(p.scheduledAt)}`
    : "/social";

  return (
    <section className={editable ? "w-full" : "max-w-3xl"}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Link href={back} className="text-ink-muted text-sm underline">
          Social planner
        </Link>
        <span className="text-ink-subtle" aria-hidden>
          /
        </span>
        <h1 className="text-base font-semibold">
          {p.id === "new"
            ? "New post"
            : p.status === "draft"
              ? "Draft post"
              : "Scheduled post"}
        </h1>
        <StateBadge state={p.state} />
        <span className="text-ink-muted text-sm">
          {p.scheduledAt
            ? `Goes out ${myt(p.scheduledAt)} (Malaysia time)`
            : "No time yet"}
        </span>
      </div>
      <ResultNote code={one(q.result)} why={one(q.why)} />

      {p.status === "scheduled" && <Channels p={p} signups={signups} />}
      {editable ? <Editor p={p} /> : <ReadOnly p={p} />}
    </section>
  );
}

async function Editor({ p }: { p: Post }) {
  const library = await listMedia();
  const chosen = new Set(p.channels.map((c) => c.channel));
  return (
    <>
      <form action={savePostAction} className="mt-4">
        <input type="hidden" name="id" value={p.id} />
        <Composer
          channels={CHANNELS.map((c) => ({
            id: c,
            label: CHANNEL_LABEL[c],
            auto: isAuto(c),
          }))}
          initialBody={p.body}
          initialLink={p.link ?? ""}
          initialChannels={[...chosen]}
          initialWhen={p.scheduledAt ? toMytInput(p.scheduledAt) : ""}
          maxBody={MAX_BODY}
          library={library.map((m) => ({ id: m.id, url: m.url, name: m.name }))}
          selectedMedia={p.media.map((m) => ({
            id: m.id,
            url: m.url,
            name: library.find((l) => l.id === m.id)?.name ?? "",
          }))}
          maxImages={MAX_IMAGES}
          scheduled={p.status === "scheduled"}
        />
      </form>

      {p.id !== "new" && (
        <>
          <form action={duplicatePostAction} className="mt-6">
            <input type="hidden" name="id" value={p.id} />
            <SubmitButton
              className="cursor-pointer text-sm underline"
              pending="Copying…"
            >
              Duplicate this post as a new draft
            </SubmitButton>
          </form>

          <form
            action={deletePostAction}
            className="border-line mt-10 space-y-2 border-t pt-4"
          >
            <input type="hidden" name="id" value={p.id} />
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" name="confirm" required className="mt-1" />
              <span>Delete this post. This can&apos;t be undone.</span>
            </label>
            <SubmitButton
              className="text-danger cursor-pointer text-sm underline"
              pending="Deleting…"
            >
              Delete post
            </SubmitButton>
          </form>
        </>
      )}
    </>
  );
}

function ReadOnly({ p }: { p: Post }) {
  return (
    <div className="mt-6 space-y-4">
      <p className="text-ink-muted text-sm">
        Part of this post has gone out, so it can no longer be changed.
      </p>
      <div className="border-line rounded-2xl border p-4 text-sm whitespace-pre-wrap">
        {p.body || <span className="text-ink-muted">(no text)</span>}
        {p.link && (
          <p className="mt-2">
            <a
              href={p.link}
              className="underline"
              rel="noopener noreferrer"
              target="_blank"
            >
              {p.link}
            </a>
          </p>
        )}
      </div>
      {p.media.length > 0 && (
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5">
          {p.media.map((m) => (
            <li key={m.id}>
              {/* eslint-disable-next-line @next/next/no-img-element -- library images are already sized by the uploader */}
              <img
                src={m.url}
                alt="Post image"
                className="aspect-square w-full rounded-lg object-cover"
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const CHANNEL_STATUS: Record<PostChannel["status"], string> = {
  pending: "Waiting",
  publishing: "Posting now",
  posted: "Posted",
  failed: "Failed",
};

function Channels({ p, signups }: { p: Post; signups: PostSignups | null }) {
  const now = new Date();
  const reached = p.scheduledAt !== null && p.scheduledAt <= now;
  const anyHand = p.channels.some(
    (c) => c.status === "failed" || needsHand(c, p.scheduledAt, now),
  );
  return (
    <div className="border-line mt-6 rounded-2xl border p-4">
      <h2 className="font-medium">Channels</h2>
      {(anyHand || reached) && (
        <div className="mt-2">
          <HandKit p={p} />
          <LateNote p={p} now={now} />
        </div>
      )}
      <ul className="mt-2 space-y-3 text-sm">
        {p.channels.map((c) => (
          <li
            key={c.channel}
            className="flex flex-wrap items-center gap-x-3 gap-y-1"
          >
            <span className="w-28 font-medium">{CHANNEL_LABEL[c.channel]}</span>
            <span className={c.status === "failed" ? "text-danger" : ""}>
              {CHANNEL_STATUS[c.status]}
              {c.status === "pending" &&
                isAuto(c.channel) &&
                !needsHand(c, p.scheduledAt, now) &&
                " (goes out automatically)"}
              {c.status === "pending" &&
                isAuto(c.channel) &&
                needsHand(c, p.scheduledAt, now) &&
                " (late: not posted automatically yet)"}
              {c.status === "pending" &&
                !isAuto(c.channel) &&
                !reached &&
                " (post by hand when it's time)"}
              {c.postedAt && ` · ${myt(c.postedAt)}`}
            </span>
            {c.externalUrl && (
              <a
                href={c.externalUrl}
                className="underline"
                target="_blank"
                rel="noopener noreferrer"
              >
                View post
              </a>
            )}
            {statsText(c) && (
              <span className="text-ink-muted">
                {statsText(c)}
                {c.statsAt && ` (checked ${myt(c.statsAt)})`}
              </span>
            )}
            {c.status === "failed" && c.error && (
              <span className="text-danger w-full">{c.error}</span>
            )}
            {c.status === "failed" && isAuto(c.channel) && (
              <form action={retryAction}>
                <input type="hidden" name="id" value={p.id} />
                <input type="hidden" name="channel" value={c.channel} />
                <SubmitButton
                  className="cursor-pointer underline"
                  pending="Retrying…"
                >
                  Retry
                </SubmitButton>
              </form>
            )}
            {(c.status === "failed" ||
              (c.status === "pending" &&
                (!isAuto(c.channel) || needsHand(c, p.scheduledAt, now)))) && (
              <form
                action={markPostedAction}
                className="flex flex-wrap items-center gap-2"
              >
                <input type="hidden" name="id" value={p.id} />
                <input type="hidden" name="channel" value={c.channel} />
                <input
                  name="url"
                  type="url"
                  placeholder="Link to the live post (optional)"
                  className={`${field} w-64 py-1`}
                />
                <SubmitButton className="cursor-pointer underline">
                  {c.status === "failed"
                    ? "I posted it by hand"
                    : "Mark posted"}
                </SubmitButton>
              </form>
            )}
          </li>
        ))}
      </ul>
      {signups &&
        (signups.optIns > 0 ||
          signups.paid > 0 ||
          p.channels.some((c) => c.status === "posted")) && (
          <p className="border-line mt-3 border-t pt-3 text-sm">
            <span className="font-medium">From this post: </span>
            {signups.optIns > 0 || signups.paid > 0 || hasOwnLink(p)
              ? signupsText(signups)
              : "sign-ups can't be counted, because it has no link to thelead.io."}
          </p>
        )}
      <BioLink p={p} />
    </div>
  );
}
