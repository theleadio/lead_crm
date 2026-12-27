// ONE-OFF read-only probe (Shawn's card, 27 Dec): does the WATI id the CRM
// saved for a picture/voice message open the file? Only the two test messages.
// Prints yes/no, status, content type and size only. Removed before the PR is final.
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
          AND x.sent_at > '2026-12-27 09:20+00' AND x.body ~ '^\\[(audio|image)')`;
  console.log(`test chats found: ${chats.length}`);
  if (chats.length === 1) {
    const rows = await sql`
      SELECT body, external_message_id FROM conversation_message
      WHERE conversation_id = ${chats[0].conversation_id} AND direction = 'in'
        AND sent_at > '2026-12-27 09:20+00' AND body ~ '^\\[(audio|image)'
      ORDER BY sent_at DESC LIMIT 2`;
    const base = new URL(host).origin;
    for (const r of rows) {
      const kind = String(r.body).match(/^\[(\w+)\]/)?.[1];
      const ev = await sql`
        SELECT payload->>'id' AS wid FROM integration_event
        WHERE source = 'wati' AND (payload->>'whatsappMessageId' = ${r.external_message_id}
                                   OR payload->>'id' = ${r.external_message_id})`;
      const ids = [
        ...new Set(ev.map((x) => x.wid).filter(Boolean)),
      ] as string[];
      console.log(
        `${kind}: saved events ${ev.length}, saved WATI id ${ids.length ? "yes" : "no"}`,
      );
      for (const id of ids.slice(0, 1)) {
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
          `${kind} via saved id: status ${res.status}, type ${res.headers.get("content-type")?.split(";")[0] ?? "none"}, size ${buf?.byteLength ?? 0}`,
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
