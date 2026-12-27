// createPerson says when the phone that is already in the CRM belongs to a bare
// WhatsApp contact (nickname + phone only). Fake names and numbers only.
import { after } from "node:test";
import assert from "node:assert/strict";
import { createPerson, findPhoneMatch } from "../lib/people/service.ts";
import { closeDb, db } from "../lib/sql.ts";
import { it, newUser } from "./seed.ts";

after(closeDb);

const input = (over: Record<string, unknown>) =>
  ({ fullName: "Fake Real Name", preferredLanguage: "en", ...over }) as never;

async function contact(phone: string, extra = "") {
  const [p] = await db()`
    INSERT INTO person (full_name, phone, phone_e164, whatsapp_e164, wati_contact_id ${db().unsafe(extra ? "," + extra.split("=")[0] : "")})
    VALUES ('Fake Nickname ~ AC', ${phone}, ${phone}, ${phone}, 'wati-fake' ${db().unsafe(extra ? "," + extra.split("=")[1] : "")})
    RETURNING id`;
  return p.id as string;
}

it("a bare WhatsApp contact is flagged when only the phone matches", async () => {
  const v = await newUser("sales");
  const id = await contact("+60190000101");
  const r = await createPerson(input({ phone: "+60 19-000 0101" }), v);
  assert.equal(r.kind, "duplicate");
  if (r.kind === "duplicate") {
    assert.equal(r.existing.id, id);
    assert.equal(r.existing.bare, true);
  }
});

it("a contact with an email is not bare", async () => {
  const v = await newUser("sales");
  await contact("+60190000102", "email='has.mail@example.test'");
  const r = await createPerson(input({ phone: "+60 19-000 0102" }), v);
  assert.equal(r.kind, "duplicate");
  if (r.kind === "duplicate") assert.equal(r.existing.bare, false);
});

it("a contact with a deal is not bare", async () => {
  const v = await newUser("sales");
  const id = await contact("+60190000103");
  await db()`INSERT INTO deal (pipeline, stage, person_id) VALUES ('individual', 'new', ${id})`;
  const r = await createPerson(input({ phone: "+60 19-000 0103" }), v);
  assert.equal(r.kind, "duplicate");
  if (r.kind === "duplicate") assert.equal(r.existing.bare, false);
});

it("findPhoneMatch tells staff before saving: bare contact, with the nickname", async () => {
  const id = await contact("+60190000104");
  const m = await findPhoneMatch("+60 19-000 0104");
  assert.equal(m?.id, id);
  assert.equal(m?.bare, true);
  assert.equal(await findPhoneMatch("+60 19-000 9999"), null);
});
