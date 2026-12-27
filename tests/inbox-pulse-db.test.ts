// The auto-refresh stamp against the database: it moves when a message
// arrives in a conversation the viewer may see, and a team member with no
// linked enquiry sees none of it. Skipped without DATABASE_URL.
import { after } from "node:test";
import assert from "node:assert/strict";
import { inboxStamp } from "../lib/inbox/pulse.ts";
import { closeDb, db } from "../lib/sql.ts";
import { it, newPerson, newUser } from "./seed.ts";

after(closeDb);

async function convo(at: string) {
  const person = await newPerson(
    `Pulse ${crypto.randomUUID().replace(/[^a-f]/g, "")}`,
  );
  const [c] = await db()`
    INSERT INTO conversation (person_id, channel, external_thread_id,
                              last_message_at, last_inbound_at)
    VALUES (${person}, 'whatsapp', ${crypto.randomUUID()}, ${at}, ${at})
    RETURNING id`;
  return c.id as string;
}

it("the stamp is the newest message time and moves on a new message", async () => {
  const support = await newUser("support");
  const id = await convo("2999-01-01T00:00:00Z");
  assert.equal(await inboxStamp(support), "2999-01-01T00:00:00.000Z");
  await db()`UPDATE conversation SET last_message_at = '2999-01-02T00:00:00Z'
             WHERE id = ${id}`;
  assert.equal(await inboxStamp(support), "2999-01-02T00:00:00.000Z");
});

it("a team-only viewer with no linked enquiry gets no stamp", async () => {
  await convo("2999-01-01T00:00:00Z");
  const marketing = await newUser("marketing");
  assert.equal(await inboxStamp(marketing), "none");
});
