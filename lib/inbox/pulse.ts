import type { Viewer } from "../auth/permissions.ts";
import { db } from "../sql.ts";
import { seesWholeInbox } from "./service.ts";

// One cheap read for the inbox's auto refresh: the time of the newest message
// in any conversation this viewer may see. Uses the conversation_recent index;
// no join for the roles that see the whole inbox.
export async function inboxStamp(viewer: Viewer): Promise<string> {
  const sql = db();
  const [r] = seesWholeInbox(viewer.role)
    ? await sql`SELECT max(c.last_message_at) AS t FROM conversation c`
    : await sql`
        SELECT max(c.last_message_at) AS t FROM conversation c
        WHERE EXISTS (
          SELECT 1 FROM enquiry e
          JOIN team_member m ON m.team_id = e.team_id AND m.user_id = ${viewer.id}
          WHERE e.conversation_id = c.id)`;
  return r?.t ? new Date(r.t as string).toISOString() : "none";
}
