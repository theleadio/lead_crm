// Student support tickets (migration 035): the help form's certificate and
// login topics. A ticket gets a number, needs the PDPA tick, links the
// student's enrolment, and sends the confirmation email. Each test is rolled
// back.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import {
  helpFormSchema,
  submitHelpForm,
  supportClassOptions,
} from "../lib/public/help.ts";
import { receiptContent } from "../lib/public/support-email.ts";
import { enquiryDetail } from "../lib/enquiries/detail.ts";
import { closeDb, db } from "../lib/sql.ts";
import { enrol, it, newClass, newPerson, newUser } from "./seed.ts";

after(closeDb);

const env = { RATE_LIMIT_SECRET: "s".repeat(32) };
const ip = () => `198.51.100.${Math.floor(Math.random() * 250) + 1}`;
const base = {
  fullName: "Tan Mei Ling",
  category: "certificate_request",
  message: "Please issue my certificate.",
  consent: "on",
};

test("a support ticket needs the consent tick and an email; a certificate needs class and name", () => {
  const parse = (o: Record<string, unknown>) =>
    helpFormSchema.safeParse({ ...base, ...o });
  const paths = (o: Record<string, unknown>) => {
    const r = parse(o);
    return r.success ? [] : r.error.issues.map((i) => i.path[0]);
  };
  assert.deepEqual(paths({ email: "a@example.test", consent: "" }).sort(), [
    "certificateName",
    "classId",
    "consent",
  ]);
  assert.ok(paths({ phone: "0123456789" }).includes("email"));
  assert.equal(
    parse({
      email: "a@example.test",
      classId: crypto.randomUUID(),
      certificateName: "TAN MEI LING",
    }).success,
    true,
  );
  assert.equal(
    parse({
      category: "login_access",
      email: "a@example.test",
    }).success,
    true,
  );
  // Other topics are unchanged: no consent tick needed.
  assert.equal(
    parse({
      category: "receipt",
      email: "a@example.test",
      consent: undefined,
    }).success,
    true,
  );
});

test("the confirmation email carries the ticket number, escaped, in both languages", () => {
  const en = receiptContent({
    name: "<b>Mei</b>",
    number: "E-000042",
    language: "en",
  });
  assert.match(en.subject, /E-000042/);
  assert.ok(!en.html.includes("<b>Mei</b>"));
  assert.match(
    receiptContent({ name: "美", number: "E-000042", language: "zh" }).html,
    /E-000042/,
  );
});

it("a certificate request links the student's enrolment and is routed to Operations", async () => {
  await db()`DELETE FROM enquiry_rule`;
  const ops = await newUser("operations");
  await db()`DELETE FROM team_member`;
  await db()`INSERT INTO team_member (team_id, user_id)
             SELECT id, ${ops.id} FROM team WHERE code = 'operations'`;
  const classId = await newClass({ status: "completed", startOffsetDays: -30 });
  const email = `cert-${crypto.randomUUID().slice(0, 8)}@example.test`;
  const personId = await newPerson("Tan Mei Ling");
  await db()`UPDATE person SET email = ${email} WHERE id = ${personId}`;
  const enrolmentId = await enrol(classId, "completed", { personId });
  await db()`UPDATE enrolment SET certificate_no = 'CERT-123' WHERE id = ${enrolmentId}`;

  const sent: { to: string; number: string }[] = [];
  const r = await submitHelpForm(
    helpFormSchema.parse({
      ...base,
      email,
      classId,
      certificateName: "TAN MEI LING",
    }),
    {
      ip: ip(),
      env,
      captcha: null,
      mail: async (m) => {
        sent.push({ to: m.to, number: m.number });
      },
    },
  );
  assert.equal(r.kind, "created");
  if (r.kind !== "created") return;
  assert.match(r.reference, /^E-\d{6}$/);
  assert.deepEqual(sent, [{ to: email, number: r.reference }]);

  const [t] = await db()`
    SELECT e.id, e.class_id, e.enrolment_id, e.assigned_user_id, tm.code AS team
    FROM enquiry e JOIN team tm ON tm.id = e.team_id
    WHERE e.number = ${r.reference}`;
  assert.equal(t.team, "operations");
  assert.equal(t.assigned_user_id, ops.id);
  assert.equal(t.class_id, classId);
  assert.equal(t.enrolment_id, enrolmentId);

  const d = await enquiryDetail(ops, t.id);
  assert.equal(d?.studentRecord?.enrolment?.certificateNo, "CERT-123");
  assert.ok(d?.studentRecord?.enrolment?.completedAt);
  assert.match(d!.messages[0].body ?? "", /Name on certificate: TAN MEI LING/);
});

it("no matching enrolment leaves the link empty; an unknown class is refused", async () => {
  const classId = await newClass();
  const email = `x-${crypto.randomUUID().slice(0, 8)}@example.test`;
  const r = await submitHelpForm(
    helpFormSchema.parse({ ...base, email, classId, certificateName: "A B" }),
    { ip: ip(), env, captcha: null, mail: async () => {} },
  );
  assert.equal(r.kind, "created");
  if (r.kind !== "created") return;
  const [t] = await db()`
    SELECT class_id, enrolment_id FROM enquiry WHERE number = ${r.reference}`;
  assert.equal(t.class_id, classId);
  assert.equal(t.enrolment_id, null);

  const bad = await submitHelpForm(
    helpFormSchema.parse({
      ...base,
      email,
      classId: crypto.randomUUID(),
      certificateName: "A B",
    }),
    { ip: ip(), env, captcha: null, mail: async () => {} },
  );
  assert.equal(bad.kind, "unknown_class");
});

it("a file must be a photo or PDF; a text file is refused and no ticket is made", async () => {
  const email = `f-${crypto.randomUUID().slice(0, 8)}@example.test`;
  const r = await submitHelpForm(
    helpFormSchema.parse({ ...base, category: "login_access", email }),
    {
      ip: ip(),
      env,
      captcha: null,
      mail: async () => {},
      file: { bytes: new TextEncoder().encode("not an image") },
    },
  );
  assert.equal(r.kind, "bad_file");
  const [n] = await db()`
    SELECT count(*)::int AS n FROM person WHERE email = ${email}`;
  assert.equal(n.n, 0);
});

it("the class picker lists real classes, not drafts", async () => {
  const open = await newClass({ startOffsetDays: -10, status: "completed" });
  const draft = await newClass({ status: "draft" });
  const ids = (await supportClassOptions()).flatMap((c) =>
    c.classes.map((x) => x.id),
  );
  assert.ok(ids.includes(open));
  assert.ok(!ids.includes(draft));
});
