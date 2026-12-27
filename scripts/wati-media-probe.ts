// ONE-OFF read-only probe (Shawn's card, 27 Dec): can WATI give back the file
// of a picture or voice message? Temporary: removed before the PR is final.
// Takes only the two test messages in the chat where the "hi" test went out.
// Prints status, content type and size ONLY: never a number, message id, link,
// file content or token.
import { closeDb, db } from "../lib/sql.ts";

const host = process.env.WATI_API_HOST;
const token = process.env.WATI_API_TOKEN;
try {
  if (!host || !token) throw new Error("WATI access is not set");
  const sql = db();
  const chats = await sql`
    SELECT DISTINCT m.conversation_id FROM conversation_message m
    WHERE m.direction = 'out' AND m.sent_at BETWEEN '2026-12-27 09:10+00' AND '2026-12-27 09:22+00'
      AND EXISTS (SELECT 1 FROM conversation_message x
        WHERE x.conversation_id = m.conversation_id AND x.direction = 'in'
          AND x.sent_at > '2026-12-27 09:20+00' AND x.body ~ '^\\[(audio|image|voice)\\]')`;
  console.log(`test chats found: ${chats.length}`);
  if (chats.length === 1) {
    const rows = await sql`
      SELECT body, external_message_id, provider_message_id, sent_at FROM conversation_message
      WHERE conversation_id = ${chats[0].conversation_id} AND direction = 'in'
        AND sent_at > '2026-12-27 09:20+00' AND body ~ '^\\[(audio|image|voice|ptt|video|document)'
      ORDER BY sent_at DESC LIMIT 4`;
    console.log(`media messages found: ${rows.length}`);
    const base = new URL(host).origin;
    for (const r of rows) {
      const kind = String(r.body).match(/^\[(\w+)\]/)?.[1];
      for (const [which, id] of [
        ["external", r.external_message_id],
        ["provider", r.provider_message_id],
      ] as const) {
        if (!id) continue;
        const res = await fetch(
          `${base}/api/ext/v3/conversations/messages/file/${encodeURIComponent(id)}`,
          {
            headers: {
              Authorization: `Bearer ${token.replace(/^Bearer\s+/i, "")}`,
            },
          },
        );
        const buf = res.ok ? await res.arrayBuffer() : null;
        console.log(
          `${kind} via ${which} id: status ${res.status}, type ${res.headers.get("content-type")?.split(";")[0] ?? "none"}, size ${buf?.byteLength ?? 0}`,
        );
      }
    }
  }
} catch (e) {
  console.error(
    `probe: ${e instanceof Error ? e.message.slice(0, 120) : "failed"}`,
  );
  process.exitCode = 1;
} finally {
  await closeDb();
}
