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
    const auth = {
      Authorization: `Bearer ${token.replace(/^Bearer\s+/i, "")}`,
    };
    const get = async (path: string) => {
      const res = await fetch(base + path, { headers: auth });
      await new Promise((r) => setTimeout(r, 150));
      return res;
    };
    type J = Record<string, unknown>;
    const list = async (
      path: string,
      key: string,
      stop?: (x: J) => boolean,
    ) => {
      const out: J[] = [];
      for (let page = 1; page < 400; page++) {
        const res = await get(
          `${path}${path.includes("?") ? "&" : "?"}page_number=${page}&page_size=100`,
        );
        if (!res.ok) throw new Error(`list ${key} status ${res.status}`);
        const items = ((await res.json()) as J)[key] as J[];
        out.push(...items);
        if (items.length < 100 || (stop && items.some(stop))) break;
      }
      return out;
    };
    const wa = String(
      (
        await sql`SELECT external_thread_id FROM conversation WHERE id = ${chats[0].conversation_id}`
      )[0].external_thread_id,
    );
    const contacts = await list(
      "/api/ext/v3/contacts",
      "contact_list",
      (c) => String(c.wa_id ?? "").replace(/\D/g, "") === wa,
    );
    const contact = contacts.find(
      (c) => String(c.wa_id ?? "").replace(/\D/g, "") === wa,
    );
    console.log(`contact found: ${contact ? "yes" : "no"}`);
    if (contact) {
      const convs = await list(
        "/api/ext/v3/conversations?channel_type=whatsapp",
        "conversation_list",
        (c) => String(c.contact_id) === String(contact.id),
      );
      const conv = convs.find(
        (c) => String(c.contact_id) === String(contact.id),
      );
      console.log(`conversation found: ${conv ? "yes" : "no"}`);
      if (conv) {
        const msgs = await list(
          `/api/ext/v3/conversations/${encodeURIComponent(String(conv.id))}/messages`,
          "message_list",
          (m) => String(m.timestamp ?? "") < "1798363000",
        );
        const media = msgs
          .filter((m) => /^(image|audio|voice|ptt)$/.test(String(m.type)))
          .slice(0, 2);
        console.log(`media in WATI list: ${media.length}`);
        for (const m of media) {
          // Field NAMES only: never a value.
          console.log(`${m.type} fields: ${Object.keys(m).sort().join(",")}`);
          const ids = [
            ["id", m.id],
            ["whatsapp_message_id", m.whatsapp_message_id],
          ] as const;
          for (const [name, id] of ids) {
            if (!id) continue;
            const res = await get(
              `/api/ext/v3/conversations/messages/file/${encodeURIComponent(String(id))}`,
            );
            const buf = res.ok ? await res.arrayBuffer() : null;
            console.log(
              `${m.type} via ${name}: status ${res.status}, type ${res.headers.get("content-type")?.split(";")[0] ?? "none"}, size ${buf?.byteLength ?? 0}`,
            );
          }
        }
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
