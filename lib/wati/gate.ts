import { db } from "../sql.ts";
import { MAIN_NUMBER } from "../whatsapp/numbers.ts";

// Dr Lau's rule (27 Dec 2026): a WhatsApp chat counts as an enquiry (and, from
// an ad, as a deal with follow-up tasks) only once the customer writes AGAIN
// after the first answer, the bot's or a staff member's. Someone who taps the
// WhatsApp button or ad, gets the bot's reply and never writes again stays in
// the Inbox: the person, the chat and the touchpoint are saved, nothing more.
//
// "Writes again" is decided on the messages' own times (sent_at, WATI's), not
// on the order their webhooks arrived: an answer needs an outbound message sent
// at or after the customer's first message, and the reply must be sent STRICTLY
// after that answer. Two quick messages before the bot answers are therefore
// not a reply to it. The check runs when a customer message arrives and again
// when an outbound message is saved, so an out-of-order pair is caught
// whichever arrives first.
//
// Not gated, working as before: a person who is already known to the CRM (an
// enquiry in another chat, a deal, an enrolment), and a chat the business
// started (its first message is outbound).
//
// If nobody ever answers (WATI or the bot down, nobody on the thread), the
// person must not vanish: after UNANSWERED_AFTER_MINUTES a chat with a
// customer message and no outbound message at all gets its enquiry anyway, so
// a person looks at it (openUnansweredChats, run by the 5-minute job).

export const UNANSWERED_AFTER_MINUTES = 15;

export type Gate =
  | { open: true; replyAt: Date | null; firstText: string; allText: string }
  | { open: false };

// Whether this chat may become an enquiry now, and when the customer's
// qualifying message was sent (null when the rule does not apply).
export async function gateFor(
  conversationId: string,
  personId: string,
): Promise<Gate> {
  const sql = db();
  const [known] = await sql`
    SELECT
      EXISTS (SELECT 1 FROM enquiry e
              WHERE e.person_id = ${personId}
                AND e.conversation_id IS DISTINCT FROM ${conversationId})
      OR EXISTS (SELECT 1 FROM deal d
                 WHERE d.person_id = ${personId} AND d.deleted_at IS NULL)
      OR EXISTS (SELECT 1 FROM enrolment n WHERE n.person_id = ${personId})
        AS known,
      (SELECT m.direction FROM conversation_message m
       WHERE m.conversation_id = ${conversationId}
       ORDER BY m.sent_at, m.created_at LIMIT 1) AS first_direction`;
  const msgs = await sql`
    SELECT direction, sent_at, body FROM conversation_message
    WHERE conversation_id = ${conversationId}
    ORDER BY sent_at, created_at`;
  const inbound = msgs.filter((m) => m.direction === "in");
  const firstText = ((inbound[0]?.body as string | null) ?? "").trim();
  const allText = inbound
    .map((m) => (m.body as string | null) ?? "")
    .join("\n");
  if (known.known || known.first_direction === "out")
    return { open: true, replyAt: null, firstText, allText };
  const reply = replyAfterAnswer(
    msgs.map((m) => ({
      direction: m.direction as "in" | "out",
      at: new Date(m.sent_at as string),
    })),
  );
  return reply
    ? { open: true, replyAt: reply, firstText, allText }
    : { open: false };
}

// Pure, so the timing rule is tested alone. Messages in any order; the time of
// the customer's first message that comes strictly after an answer, where the
// answer is an outbound message at or after the customer's first message.
export function replyAfterAnswer(
  msgs: { direction: "in" | "out"; at: Date }[],
): Date | null {
  const ins = msgs.filter((m) => m.direction === "in").map((m) => m.at);
  if (ins.length < 2) return null;
  const firstIn = new Date(Math.min(...ins.map((d) => d.getTime())));
  const answers = msgs
    .filter((m) => m.direction === "out" && m.at >= firstIn)
    .map((m) => m.at);
  if (!answers.length) return null;
  const firstAnswer = new Date(Math.min(...answers.map((d) => d.getTime())));
  const later = ins
    .filter((d) => d > firstAnswer)
    .sort((a, b) => a.getTime() - b.getTime());
  return later[0] ?? null;
}

// Chats nobody answered: a customer message older than the wait, no outbound
// message at all, no enquiry yet, and the person not gated otherwise. Returns
// the (conversation, person, first message) rows to open.
export async function unansweredChats(
  now: Date = new Date(),
): Promise<{ conversationId: string; personId: string; at: Date }[]> {
  const cutoff = new Date(now.getTime() - UNANSWERED_AFTER_MINUTES * 60_000);
  const rows = await db()`
    SELECT c.id AS conversation_id, c.person_id, f.t AS at
    FROM conversation c
    JOIN LATERAL (
      SELECT min(m.sent_at) AS t FROM conversation_message m
      WHERE m.conversation_id = c.id AND m.direction = 'in') f ON f.t IS NOT NULL
    WHERE c.channel = 'whatsapp' AND c.business_phone = ${MAIN_NUMBER}
      AND f.t <= ${cutoff}
      AND f.t >= ${new Date(now.getTime() - 24 * 3_600_000)}
      AND NOT EXISTS (SELECT 1 FROM conversation_message o
                      WHERE o.conversation_id = c.id AND o.direction = 'out')
      AND NOT EXISTS (SELECT 1 FROM enquiry e WHERE e.conversation_id = c.id)
    ORDER BY f.t
    LIMIT 100`;
  return rows.map((r) => ({
    conversationId: r.conversation_id as string,
    personId: r.person_id as string,
    at: new Date(r.at as string),
  }));
}
