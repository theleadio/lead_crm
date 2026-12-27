// The refusals of the ticket-file route's lookup, against the database. Each
// test rolls back. The happy path needs the storage service and is checked
// on the deploy. Skipped without DATABASE_URL.
import { after } from "node:test";
import assert from "node:assert/strict";
import { readEnquiryAttachment } from "../lib/enquiries/attachment.ts";
import { closeDb, db } from "../lib/sql.ts";
import { it, newPerson, newUser } from "./seed.ts";

after(closeDb);

async function ticket(paths: string[]) {
  const sql = db();
  const person = await newPerson(
    `Attach ${crypto.randomUUID().replace(/[^a-f]/g, "")}`,
  );
  const [c] = await sql`
    INSERT INTO conversation (person_id, channel, external_thread_id,
                              last_message_at, last_inbound_at)
    VALUES (${person}, 'web_form', ${crypto.randomUUID()}, now(), now())
    RETURNING id`;
  const [m] = await sql`
    INSERT INTO conversation_message (conversation_id, person_id, channel,
      direction, external_message_id, body, status, attachment_paths)
    VALUES (${c.id}, ${person}, 'web_form', 'in', ${crypto.randomUUID()},
            'hi', 'received', ${paths})
    RETURNING id`;
  const [e] = await sql`
    INSERT INTO enquiry (person_id, channel, status, conversation_id)
    VALUES (${person}, 'web_form', 'open', ${c.id}) RETURNING id`;
  return { enquiry: e.id as string, message: m.id as string };
}

const good = () => `support/${crypto.randomUUID()}`;

it("a viewer with no access to the ticket gets not_found", async () => {
  const t = await ticket([good()]);
  const marketing = await newUser("marketing");
  assert.deepEqual(
    await readEnquiryAttachment(marketing, t.enquiry, t.message, 0),
    {
      kind: "not_found",
    },
  );
});

it("a message of another ticket is not found under this ticket", async () => {
  const a = await ticket([good()]);
  const b = await ticket([good()]);
  const support = await newUser("support");
  assert.deepEqual(
    await readEnquiryAttachment(support, a.enquiry, b.message, 0),
    {
      kind: "not_found",
    },
  );
});

it("an index with no file is not found", async () => {
  const t = await ticket([good()]);
  const support = await newUser("support");
  assert.deepEqual(
    await readEnquiryAttachment(support, t.enquiry, t.message, 5),
    {
      kind: "not_found",
    },
  );
});

it("a path outside the help-form files is never signed", async () => {
  const support = await newUser("support");
  for (const key of [
    "payments/abc",
    "support/../payments/abc",
    "/etc/passwd",
  ]) {
    const t = await ticket([key]);
    assert.deepEqual(
      await readEnquiryAttachment(support, t.enquiry, t.message, 0),
      { kind: "not_found" },
      key,
    );
  }
});
