import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/sales/auth/current-user";
import { CHANNEL_LABEL } from "@/lib/sales/social/planner";
import {
  listReplies,
  MAX_MESSAGE,
  repliesReady,
  REPLY_CHANNELS,
  type ReplyRule,
} from "@/lib/sales/social/replies";
import { canUseSocial } from "@/lib/sales/social/social";
import {
  Badge,
  button,
  field,
  ghostButton,
  myt,
  NoAccess,
  switchInput,
} from "../../ui";
import { ResultNote } from "../shared";
import { SubmitButton } from "../submit-button";
import { deleteRuleAction, saveRuleAction, saveTestersAction } from "./actions";

// Keyword auto-replies to comments. Test mode only: messages go to the names
// on the tester list and to nobody else (lib/sales/social/replies.ts).
export default async function RepliesPage({
  searchParams,
}: PageProps<"/social/replies">) {
  const user = await getCurrentUser();
  if (!user) redirect("/sign-in");
  if (!canUseSocial(user.role)) return <NoAccess />;
  const q = await searchParams;
  const one = (v: string | string[] | undefined) =>
    Array.isArray(v) ? v[0] : v;
  const ready = await repliesReady();
  const data = ready ? await listReplies() : null;

  return (
    <section className="max-w-3xl">
      <Link href="/social" className="text-ink-muted text-sm underline">
        Social planner
      </Link>
      <h1 className="mt-2 text-2xl font-semibold">Comment auto-replies</h1>
      <p className="text-ink-muted mt-1 text-sm">
        When someone comments a keyword on a Facebook or Instagram post, they
        get one private message. Test mode: only the testers below get it, never
        the public.
      </p>
      <ResultNote code={one(q.result)} why={one(q.why)} />

      {!data ? (
        <p className="border-line bg-surface-muted mt-6 rounded-2xl border p-6 text-sm">
          Not set up yet. The database file for auto-replies has to be run
          first.
        </p>
      ) : (
        <>
          <h2 className="mt-8 font-medium">Testers</h2>
          <form action={saveTestersAction} className="mt-2">
            <label htmlFor="testers" className="text-ink-muted text-sm">
              Instagram usernames or Facebook names, one per line. Spell them
              exactly as they show on the comment.
            </label>
            <textarea
              id="testers"
              name="testers"
              rows={3}
              defaultValue={data.testers.join("\n")}
              className={`${field} mt-1.5 block w-full`}
            />
            <SubmitButton className={`${ghostButton} mt-2`}>
              Save testers
            </SubmitButton>
          </form>

          <h2 className="mt-8 font-medium">Keyword rules</h2>
          <ul className="mt-2 space-y-4">
            {data.rules.map((r) => (
              <li key={r.id} className="border-line rounded-2xl border p-4">
                <RuleForm rule={r} />
                <form action={deleteRuleAction} className="mt-3">
                  <input type="hidden" name="id" value={r.id} />
                  <SubmitButton
                    className="text-danger cursor-pointer text-sm underline"
                    pending="Deleting…"
                  >
                    Delete this rule
                  </SubmitButton>
                </form>
              </li>
            ))}
            <li className="border-line rounded-2xl border border-dashed p-4">
              <h3 className="mb-3 text-sm font-medium">New rule</h3>
              <RuleForm rule={null} />
            </li>
          </ul>

          <h2 className="mt-8 font-medium">Last messages</h2>
          {data.sent.length === 0 ? (
            <p className="text-ink-muted mt-2 text-sm">
              Nothing has been sent yet.
            </p>
          ) : (
            <ul className="mt-2 space-y-2 text-sm">
              {data.sent.map((s) => (
                <li
                  key={`${s.channel}:${s.commentId}`}
                  className="flex flex-wrap items-center gap-x-3 gap-y-1"
                >
                  <Badge
                    tone={
                      s.status === "sent"
                        ? "green"
                        : s.status === "failed"
                          ? "red"
                          : "amber"
                    }
                  >
                    {s.status === "sent"
                      ? "Sent"
                      : s.status === "failed"
                        ? "Failed"
                        : "Not confirmed"}
                  </Badge>
                  <span className="font-medium">{s.name}</span>
                  <span className="text-ink-muted">
                    {CHANNEL_LABEL[s.channel]} · {myt(s.at)}
                  </span>
                  {s.error && (
                    <span className="text-danger w-full">{s.error}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

function RuleForm({ rule }: { rule: ReplyRule | null }) {
  const id = rule?.id ?? "new";
  return (
    <form action={saveRuleAction} className="space-y-3 text-sm">
      <input type="hidden" name="id" value={rule?.id ?? ""} />
      <div>
        <label htmlFor={`k-${id}`} className="font-medium">
          Keywords
        </label>
        <input
          id={`k-${id}`}
          name="keywords"
          required
          defaultValue={rule?.keywords.join(", ")}
          placeholder="info, details, 课程"
          className={`${field} mt-1 block w-full`}
        />
        <p className="text-ink-muted mt-1 text-xs">
          Separate with commas. Any one of them in a comment is enough. Capital
          letters don&apos;t matter.
        </p>
      </div>
      <div>
        <label htmlFor={`m-${id}`} className="font-medium">
          Private message
        </label>
        <textarea
          id={`m-${id}`}
          name="message"
          required
          rows={4}
          maxLength={MAX_MESSAGE}
          defaultValue={rule?.message}
          className={`${field} mt-1 block w-full`}
        />
      </div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        {REPLY_CHANNELS.map((c) => (
          <label key={c} className="flex items-center gap-2">
            <input
              type="checkbox"
              name="channels"
              value={c}
              defaultChecked={rule ? rule.channels.includes(c) : true}
            />
            {CHANNEL_LABEL[c]}
          </label>
        ))}
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            name="on"
            defaultChecked={rule?.mode === "test"}
            className={switchInput}
          />
          On for testers
        </label>
        <span className="flex-1" />
        <SubmitButton className={button}>
          {rule ? "Save rule" : "Add rule"}
        </SubmitButton>
      </div>
    </form>
  );
}
