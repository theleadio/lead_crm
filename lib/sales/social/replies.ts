import { writeAudit } from "../audit.ts";
import { isUuid } from "../crm/people.ts";
import { db, withTransaction } from "../sql.ts";
import type { SocialAccounts } from "./connect.ts";
import { graph, GraphError } from "./graph.ts";
import { canUseSocial, SocialError, type Actor } from "./social.ts";

// Keyword auto-replies: a comment containing a rule's keyword gets one private
// message (Meta's "private replies": POST /{page}/messages with the comment's
// id as the recipient, for Facebook and Instagram alike; one message per
// comment, within 7 days).
//
// TEST MODE ONLY. A rule acts when its mode is 'test' and the commenter is on
// the tester list. Replying to the public very likely needs Meta's Advanced
// Access (App Review), and Shawn's yes.

export const REPLY_CHANNELS = ["facebook", "instagram"] as const;
export type ReplyChannel = (typeof REPLY_CHANNELS)[number];
export const MAX_MESSAGE = 1000;
export const MAX_KEYWORDS = 10;
export const MAX_TESTERS = 50;

// ---- The notice -------------------------------------------------------------

export type CommentNotice = {
  channel: ReplyChannel;
  commentId: string;
  postId: string;
  fromId: string;
  fromName: string;
  text: string;
};

const str = (v: unknown) => (typeof v === "string" && v ? v : null);

// New comments in a Meta webhook body. Facebook: object "page", field "feed",
// item "comment", verb "add". Instagram: object "instagram", field "comments".
// LEAD's own comments are left out: entry.id is the account's id.
export function commentNotices(body: unknown): CommentNotice[] {
  const b = body as { object?: unknown; entry?: unknown };
  const out: CommentNotice[] = [];
  if (!Array.isArray(b?.entry)) return out;
  for (const e of b.entry as { id?: unknown; changes?: unknown }[]) {
    if (!Array.isArray(e?.changes)) continue;
    for (const c of e.changes as {
      field?: unknown;
      value?: Record<string, unknown>;
    }[]) {
      const v = c?.value;
      if (!v) continue;
      const from = (v.from ?? {}) as Record<string, unknown>;
      let n: Record<keyof CommentNotice, string | null>;
      if (
        b.object === "page" &&
        c.field === "feed" &&
        v.item === "comment" &&
        v.verb === "add"
      )
        n = {
          channel: "facebook",
          commentId: str(v.comment_id),
          postId: str(v.post_id),
          fromId: str(from.id),
          fromName: str(from.name),
          text: str(v.message),
        };
      else if (b.object === "instagram" && c.field === "comments")
        n = {
          channel: "instagram",
          // Meta's two Instagram logins name it differently.
          commentId: str(v.comment_id) ?? str(v.id),
          postId: str((v.media as { id?: unknown } | undefined)?.id),
          fromId: str(from.id),
          fromName: str(from.username),
          text: str(v.text),
        };
      else continue;
      if (Object.values(n).some((x) => x === null)) continue;
      if (n.fromId === String(e.id)) continue;
      out.push(n as CommentNotice);
    }
  }
  return out;
}

const norm = (s: string) => s.normalize("NFKC").toLowerCase().trim();

// Is the keyword in the comment as a whole word? "ai" matches "AI please!" but
// not "maid". Chinese has no spaces between words, so there it matches anywhere.
export function hasKeyword(text: string, keyword: string): boolean {
  const k = norm(keyword);
  if (!k) return false;
  if (/\p{Script=Han}/u.test(k)) return norm(text).includes(k);
  const safe = k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{N}])${safe}(?![\\p{L}\\p{N}])`, "u").test(
    norm(text),
  );
}

export const testerName = (s: string) => norm(s).replace(/^@/, "");

// False until migration 015 has run: the webhook also carries leads, so it
// must keep working without these tables.
export async function repliesReady(): Promise<boolean> {
  const [r] =
    await db()`SELECT to_regclass('sales.social_reply') IS NOT NULL AS ok`;
  return r.ok;
}

// Finds the rule and claims the comment. Committed before Meta is called, and
// a comment (or the same person under the same post) is claimed only once, so
// a repeated notice never sends twice. Null: nothing to send.
export async function claimReply(
  n: CommentNotice,
): Promise<{ message: string } | null> {
  const sql = db();
  const rules = await sql`
    SELECT id, keywords, message FROM sales.social_reply_rule
    WHERE mode = 'test' AND ${n.channel} = ANY(channels)
      AND EXISTS (SELECT 1 FROM sales.social_reply_tester
                  WHERE name = ${testerName(n.fromName)})
    ORDER BY created_at, id`;
  const rule = rules.find((r) =>
    (r.keywords as string[]).some((k) => hasKeyword(n.text, k)),
  );
  if (!rule) return null;
  const [row] = await sql`
    INSERT INTO sales.social_reply
      (channel, comment_id, rule_id, post_id, commenter_id, commenter_name)
    VALUES (${n.channel}, ${n.commentId}, ${rule.id}, ${n.postId},
            ${n.fromId}, ${n.fromName})
    ON CONFLICT DO NOTHING
    RETURNING comment_id`;
  return row ? { message: rule.message as string } : null;
}

// Sends a claimed reply once and records how it went. Never retried: Meta
// allows one message per comment, and a cut-off call may have delivered it.
export async function sendReply(
  n: CommentNotice,
  message: string,
  connect: () => Promise<SocialAccounts | null>,
): Promise<boolean> {
  let error: string | null = null;
  try {
    const accounts = await connect();
    if (!accounts)
      error = "META_SYSTEM_USER_TOKEN is not set on the website's server.";
    else
      await graph(
        accounts.facebook,
        "Meta",
        "POST",
        `${accounts.facebook.pageId}/messages`,
        {
          recipient: JSON.stringify({ comment_id: n.commentId }),
          message: JSON.stringify({ text: message }),
        },
        "message_id",
      );
  } catch (e) {
    if (!(e instanceof GraphError)) throw e;
    error = e.message;
  }
  await db()`
    UPDATE sales.social_reply
    SET status = ${error ? "failed" : "sent"}, error = ${error}
    WHERE channel = ${n.channel} AND comment_id = ${n.commentId}`;
  return !error;
}

// ---- The rules page ---------------------------------------------------------

export type ReplyRule = {
  id: string;
  keywords: string[];
  message: string;
  channels: ReplyChannel[];
  mode: "off" | "test" | "live";
};
export type SentReply = {
  channel: ReplyChannel;
  commentId: string;
  name: string;
  status: "sending" | "sent" | "failed";
  error: string | null;
  at: Date;
};

async function guard(actor: Actor) {
  if (canUseSocial(actor.role)) return;
  await writeAudit({
    userId: actor.id,
    action: "permission_denied",
    entity: "social_reply_rule",
    entityId: null,
    before: null,
    after: null,
  });
  throw new SocialError("forbidden", "Not allowed.");
}

export async function listReplies(): Promise<{
  rules: ReplyRule[];
  testers: string[];
  sent: SentReply[];
}> {
  const sql = db();
  const rules = await sql`
    SELECT id, keywords, message, channels, mode
    FROM sales.social_reply_rule ORDER BY created_at, id`;
  const testers =
    await sql`SELECT name FROM sales.social_reply_tester ORDER BY name`;
  const sent = await sql`
    SELECT channel, comment_id, commenter_name, status, error, created_at
    FROM sales.social_reply ORDER BY created_at DESC LIMIT 30`;
  return {
    rules: rules as unknown as ReplyRule[],
    testers: testers.map((t) => t.name),
    sent: sent.map((s) => ({
      channel: s.channel,
      commentId: s.comment_id,
      name: s.commenter_name,
      status: s.status,
      error: s.error,
      at: s.created_at,
    })),
  };
}

export async function saveRule(
  actor: Actor,
  input: {
    id: string | null;
    keywords: string;
    message: string;
    channels: string[];
    on: boolean;
  },
): Promise<void> {
  await guard(actor);
  const keywords = [
    ...new Set(
      input.keywords
        .split(/[,，\n]/)
        .map(norm)
        .filter(Boolean),
    ),
  ];
  const message = input.message.replace(/\r\n/g, "\n").trim();
  const channels = REPLY_CHANNELS.filter((c) => input.channels.includes(c));
  if (
    keywords.length === 0 ||
    keywords.length > MAX_KEYWORDS ||
    keywords.some((k) => k.length > 40)
  )
    throw new SocialError("invalid", "reply_keywords");
  if (!message || message.length > MAX_MESSAGE)
    throw new SocialError("invalid", "reply_message");
  if (channels.length === 0) throw new SocialError("invalid", "pick_channel");
  if (input.id !== null && !isUuid(input.id))
    throw new SocialError("not_found", "That rule is gone.");
  const mode = input.on ? "test" : "off";
  await withTransaction(async () => {
    const sql = db();
    const [r] = input.id
      ? await sql`
          UPDATE sales.social_reply_rule
          SET keywords = ${keywords}, message = ${message},
              channels = ${channels}, mode = ${mode}, updated_at = now()
          WHERE id = ${input.id} RETURNING id`
      : await sql`
          INSERT INTO sales.social_reply_rule
            (created_by, keywords, message, channels, mode)
          VALUES (${actor.id}, ${keywords}, ${message}, ${channels}, ${mode})
          RETURNING id`;
    if (!r) throw new SocialError("not_found", "That rule is gone.");
    await writeAudit({
      userId: actor.id,
      action: input.id ? "update" : "create",
      entity: "social_reply_rule",
      entityId: r.id,
      before: null,
      after: { keywords, message, channels, mode },
    });
  });
}

export async function deleteRule(actor: Actor, id: string): Promise<void> {
  await guard(actor);
  if (!isUuid(id)) throw new SocialError("not_found", "That rule is gone.");
  await withTransaction(async () => {
    const [r] = await db()`
      DELETE FROM sales.social_reply_rule WHERE id = ${id}
      RETURNING keywords, message`;
    if (!r) throw new SocialError("not_found", "That rule is gone.");
    await writeAudit({
      userId: actor.id,
      action: "delete",
      entity: "social_reply_rule",
      entityId: id,
      before: { keywords: r.keywords, message: r.message },
      after: null,
    });
  });
}

export async function saveTesters(actor: Actor, text: string): Promise<void> {
  await guard(actor);
  const names = [
    ...new Set(
      text
        .split(/[,，\n]/)
        .map(testerName)
        .filter(Boolean),
    ),
  ];
  if (names.length > MAX_TESTERS || names.some((n) => n.length > 100))
    throw new SocialError("invalid", "reply_testers");
  await withTransaction(async () => {
    const sql = db();
    await sql`DELETE FROM sales.social_reply_tester`;
    if (names.length)
      await sql`
        INSERT INTO sales.social_reply_tester (name)
        SELECT unnest(${names}::text[])`;
    await writeAudit({
      userId: actor.id,
      action: "update",
      entity: "social_reply_rule",
      entityId: null,
      before: null,
      after: { testers: names.length },
    });
  });
}
