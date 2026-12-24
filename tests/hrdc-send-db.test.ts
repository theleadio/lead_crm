// Sending the HRDC grant email and the WhatsApp reminder (22 Dec 2026). Resend,
// WATI and the file store are fakes: nothing leaves the machine. Each DB test
// rolls back.
import { after } from "node:test";
import assert from "node:assert/strict";
import { fromRuns } from "../lib/deals/message-marks.ts";
import type { Viewer } from "../lib/auth/permissions.ts";
import {
  hrdcEmailDraft,
  sendHrdcEmail,
  sendHrdcWhatsApp,
} from "../lib/deals/hrdc-send.ts";
import { closeDb, db } from "../lib/sql.ts";
import { it, newClass, newPerson, newUser } from "./seed.ts";

after(closeDb);

const PDF = new TextEncoder().encode("%PDF-1.7 test");
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const ENV = { RESEND_API_KEY: "re_test", EMAIL_FROM: "LEAD <x@lead.test>" };

const phoneNo = () => `+6012${Math.floor(1000000 + Math.random() * 8999999)}`;

async function setup(
  o: {
    email?: string | null;
    quotation?: boolean;
    brochure?: boolean;
    phone?: string | null;
    owner?: string;
  } = {},
) {
  const personId = await newPerson("Kim Yeng");
  const email =
    o.email === undefined ? `${crypto.randomUUID()}@lead.test` : o.email;
  await db()`
    UPDATE person SET email = ${email}, phone_e164 = ${o.phone ?? null},
                      ic_number = '900101-14-5678' WHERE id = ${personId}`;
  const [c] = await db()`
    INSERT INTO course (code, name_en, track, duration_days, hrdc_programme_code)
    VALUES (${`T-${crypto.randomUUID()}`}, 'AI Business Professional', 'workshop', 1,
            '10001793595') RETURNING id`;
  const classId = await newClass({ courseId: c.id });
  if (o.brochure !== false)
    await db()`UPDATE class SET hrdc_brochure_key = ${`class/${classId}/b`} WHERE id = ${classId}`;
  const [d] = await db()`
    INSERT INTO deal (pipeline, stage, class_id, person_id, course_id, headcount, funding_type,
                      owner_user_id)
    VALUES ('corporate', 'new', ${classId}, ${personId}, ${c.id}, 1, 'hrdc', ${o.owner ?? null})
    RETURNING id`;
  if (o.quotation !== false)
    await db()`UPDATE deal SET hrdc_document_key = ${`deal/${d.id}/q`} WHERE id = ${d.id}`;
  return {
    id: d.id as string,
    email,
    personId,
    courseId: c.id as string,
    classId,
  };
}

const version = async (id: string) =>
  Number((await db()`SELECT version FROM deal WHERE id = ${id}`)[0].version);

function resend(status = 200) {
  const calls: { headers: Record<string, string>; body: any }[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    calls.push({
      headers: init.headers as Record<string, string>,
      body: JSON.parse(String(init.body)),
    });
    if (status === 0) throw new Error("timeout");
    return new Response("{}", { status });
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}

const send = async (
  id: string,
  viewer: Viewer,
  r = resend(),
  o: {
    read?: (key: string) => Promise<Uint8Array | null>;
    env?: Record<string, string | undefined>;
    fields?: object;
    version?: number;
  } = {},
) => {
  const draft = await hrdcEmailDraft(id, viewer);
  assert.ok(draft.kind === "ok");
  return sendHrdcEmail(
    id,
    { ...draft.fields, submitBy: "2099-01-05", ...o.fields },
    o.version ?? (await version(id)),
    viewer,
    {
      fetchImpl: r.fetchImpl,
      read: o.read ?? (async () => PDF),
      env: o.env ?? ENV,
    },
  );
};

const openTasks = (id: string) => db()`
  SELECT (due_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date::text AS due FROM task
  WHERE deal_id = ${id} AND type = 'hrdc_deadline' AND done_at IS NULL`;

it("draft: filled from the deal, the course and the participants", async () => {
  const v = await newUser("finance");
  const { id, email, personId } = await setup();
  // Greeted by full name, not the name they go by.
  await db()`UPDATE person SET preferred_name = 'KY' WHERE id = ${personId}`;
  const d = await hrdcEmailDraft(id, v);
  assert.ok(d.kind === "ok");
  assert.equal(d.to, email);
  assert.equal(d.fields.name, "Kim Yeng");
  assert.equal(d.fields.programme, "AI Business Professional");
  assert.equal(d.fields.programmeCode, "10001793595");
  assert.match(d.fields.submitBy, /^\d{4}-\d{2}-\d{2}$/);
  assert.deepEqual(d.missing, []);

  const bare = await setup({ email: null, quotation: false, brochure: false });
  const m = await hrdcEmailDraft(bare.id, v);
  assert.ok(m.kind === "ok");
  assert.equal(m.missing.length, 3);
  assert.equal(
    (await hrdcEmailDraft(id, await newUser("marketing"))).kind,
    "forbidden",
  );
});

it("draft: asks for the Grant ID only once every participant is in", async () => {
  const v = await newUser("finance");
  const { id, personId, classId } = await setup();
  const ask = async () => {
    const d = await hrdcEmailDraft(id, v);
    assert.ok(d.kind === "ok");
    assert.equal(d.fields.message, null);
    return d.fields.ask;
  };
  assert.equal(await ask(), "details");
  await db()`
    INSERT INTO enrolment (person_id, class_id, deal_id, status, payer_type)
    VALUES (${personId}, ${classId}, ${id}, 'payment_pending', 'company')`;
  assert.equal(await ask(), "grant_id");
  await db()`UPDATE deal SET headcount = 2 WHERE id = ${id}`;
  assert.equal(await ask(), "details");
});

it("email: the subject has both days of the class, and an edited one is sent as typed", async () => {
  const v = await newUser("finance");
  const { id, classId } = await setup();
  await db()`
    UPDATE class SET start_date = '2099-01-25', end_date = '2099-01-26' WHERE id = ${classId}`;
  const draft = await hrdcEmailDraft(id, v);
  assert.ok(draft.kind === "ok");
  assert.equal(draft.fields.trainingEnd, "2099-01-26");
  const r = resend();
  assert.deepEqual(await send(id, v, r), { kind: "sent" });
  assert.match(r.calls[0].body.subject, /\(25 & 26 January 2099\)$/);
  const again = resend();
  const subject = "HRDC | AI Agents Foundation (25 & 26 January 2099)";
  assert.deepEqual(await send(id, v, again, { fields: { subject } }), {
    kind: "sent",
  });
  assert.equal(again.calls[0].body.subject, subject);
});

it("email: an edited message is sent as typed, but keeps the date and the quotation link", async () => {
  const v = await newUser("finance");
  const { id } = await setup();
  const refused = async (message: string, says: RegExp) => {
    const r = resend();
    const out = await send(id, v, r, { fields: { message } });
    assert.ok(out.kind === "invalid", JSON.stringify(out));
    assert.match(out.message, says);
    assert.equal(r.calls.length, 0);
  };
  await refused("  ", /message/);
  await refused("Hi, submit by 06 Jan 2099.", /05 Jan 2099/);
  await refused("By 05 Jan 2099. Tan 900101 14 5678", /IC numbers/);
  await refused("By 05 Jan 2099. Tan 900101.14.5678", /IC numbers/);
  await refused("By 05 Jan 2099. Tan 900101/14/5678", /IC numbers/);
  // Half in bold: still an IC number, and still the date.
  const half = (a: string, b: string) =>
    fromRuns([
      { text: a, yellow: false, bold: true },
      { text: b, yellow: true, bold: false },
    ]);
  await refused(`By 05 Jan 2099. ${half("900101-1", "4-5678")}`, /IC numbers/);
  await refused(half(" ", "\n "), /message/);
  for (const ic of [
    "900101·14·5678",
    "900101,14,5678",
    "９００１０１-１４-５６７８",
    "900101-1\u200b4-56\u00ad78",
  ])
    await refused(`By 05 Jan 2099. ${ic}`, /IC numbers/);
  const split = resend();
  assert.deepEqual(
    await send(id, v, split, {
      fields: { message: half("By 05 J", "an 2099") },
    }),
    { kind: "sent" },
  );
  assert.equal(split.calls[0].body.text, "By 05 Jan 2099");

  const link = "https://bukku.test/q/900101145678";
  await db()`
    UPDATE deal SET hrdc_document_key = NULL, hrdc_quote_link = ${link} WHERE id = ${id}`;
  await refused("Hi, submit by 05 Jan 2099.", /quotation link/);
  const r = resend();
  const message = `Hi, submit by 05 Jan 2099. Quotation: ${link}`;
  assert.deepEqual(await send(id, v, r, { fields: { message } }), {
    kind: "sent",
  });
  assert.equal(r.calls[0].body.text, message);
});

it("email: the course's user guide goes with it, and the wording says so; an unreadable one stops it", async () => {
  const v = await newUser("finance");
  const { id, courseId } = await setup();
  const none = await hrdcEmailDraft(id, v);
  assert.ok(none.kind === "ok" && !none.userGuide);
  await db()`
    UPDATE course SET hrdc_user_guide_key = ${`course/${courseId}/g`},
                      hrdc_user_guide_name = 'HRDC User Guide - Claude AI Mastery.pdf'
    WHERE id = ${courseId}`;
  const draft = await hrdcEmailDraft(id, v);
  assert.ok(draft.kind === "ok" && draft.userGuide);
  assert.deepEqual(draft.missing, []);

  const pdf = new TextEncoder().encode("%PDF-1.7 test");
  const lost = await send(id, v, resend(), {
    read: async (key) => (key.startsWith("course/") ? null : pdf),
  });
  assert.ok(lost.kind === "invalid" && /^User guide: /.test(lost.message));

  const r = resend();
  assert.deepEqual(await send(id, v, r), { kind: "sent" });
  assert.deepEqual(
    r.calls[0].body.attachments.map((a: { filename: string }) => a.filename),
    [
      "Quotation.pdf",
      "Brochure.pdf",
      "HRDC User Guide - Claude AI Mastery.pdf",
    ],
  );
  assert.match(
    r.calls[0].body.text,
    /attached the programme brochure, quotation and HRDC user guide for/,
  );
});

it("email: Finance sends it with both PDFs; the date, the task and the audit are saved", async () => {
  const v = await newUser("finance");
  const { id, email } = await setup();
  const before = await version(id);
  const r = resend();
  assert.deepEqual(await send(id, v, r), { kind: "sent" });
  assert.equal(r.calls.length, 1);
  const { headers, body } = r.calls[0];
  assert.equal(headers["Idempotency-Key"], `hrdc-email-${id}-v${before}`);
  assert.deepEqual(body.to, [email]);
  assert.equal(body.reply_to, "hi@thelead.io");
  // The team looks back at what was sent in this inbox.
  assert.deepEqual(body.bcc, ["hi@thelead.io"]);
  assert.deepEqual(
    body.attachments.map((a: { filename: string }) => a.filename),
    ["Quotation.pdf", "Brochure.pdf"],
  );
  assert.equal(
    Buffer.from(body.attachments[0].content, "base64").toString(),
    "%PDF-1.7 test",
  );
  assert.match(body.text, /submit your applications by 05 Jan 2099/);

  const [d] = await db()`
    SELECT hrdc_deadline_date::text AS d, hrdc_email_sent_at AS sent FROM deal WHERE id = ${id}`;
  assert.equal(d.d, "2099-01-05");
  assert.ok(d.sent);
  // No company or headcount yet: the quotation is out all the same.
  assert.equal(
    (await db()`SELECT stage FROM deal WHERE id = ${id}`)[0].stage,
    "quotation_sent",
  );
  const tasks = await openTasks(id);
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].due, "2099-01-05");
  const audit = JSON.stringify(
    await db()`SELECT before, after FROM audit_log WHERE entity_id = ${id}`,
  );
  assert.match(audit, /2099-01-05/);
  assert.ok(!audit.includes(email!));
  assert.ok(!audit.includes("900101"));

  // The version moved, so the same screen can't send it again by accident.
  const again = resend();
  assert.equal((await send(id, v, again, { version: before })).kind, "stale");
  assert.equal(again.calls.length, 0);
});

it("email: nothing leaves when something is missing or wrong", async () => {
  const v = await newUser("sales");
  const refused = async (
    s: { id: string },
    o: Parameters<typeof send>[3] = {},
  ) => {
    const r = resend();
    const out = await send(s.id, v, r, o);
    assert.equal(r.calls.length, 0);
    assert.equal(out.kind, "invalid", JSON.stringify(out));
  };
  await refused(await setup({ email: null }));
  await refused(await setup({ quotation: false }));
  await refused(await setup({ brochure: false }));
  const ok = await setup();
  await refused(ok, { read: async (k) => (k.endsWith("/q") ? PNG : PDF) });
  await refused(ok, { fields: { programmeCode: " " } });
  await refused(ok, { fields: { trainingDate: "2027-02-31" } });
  await refused(ok, {
    fields: { trainingDate: "2027-01-26", trainingEnd: "2027-01-25" },
  });
  await refused(ok, { fields: { subject: "  " } });
  await refused(ok, { fields: { subject: "HRDC 900101-14-5678" } });
  await refused(ok, { fields: { name: "900101\uE000-14-5678" } });
  await refused(ok, { fields: { submitBy: "2020-01-01" } });
  await refused(ok, { fields: { submitBy: "2099-02-31" } });
  await refused(ok, { fields: { participants: "Tan 900101-14-5678" } });
  assert.equal(
    (await send(ok.id, v, resend(), { env: {} })).kind,
    "not_configured",
  );
});

it("email: a refusal or no answer from Resend leaves the deal as it was", async () => {
  const v = await newUser("sales");
  const { id } = await setup();
  const before = await version(id);
  assert.equal((await send(id, v, resend(500))).kind, "send_failed");
  assert.equal((await send(id, v, resend(0))).kind, "send_failed");
  // The key was used before with other wording: the first try may have gone.
  assert.equal((await send(id, v, resend(409))).kind, "maybe_sent");
  assert.equal(await version(id), before);
  assert.equal((await openTasks(id)).length, 0);
});

// ---- WhatsApp -----------------------------------------------------------------

function wati(status = 200) {
  const calls: any[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    calls.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify({ result: true }), { status });
  }) as unknown as typeof fetch;
  return { calls, o: { host: "https://wati.test", token: "t", fetchImpl } };
}

it("WhatsApp: the template goes to a person with no thread yet, and shows in their thread", async () => {
  const v = await newUser("finance");
  const phone = phoneNo();
  const { id, personId } = await setup({ phone });
  await send(id, v);
  const w = wati();
  assert.deepEqual(await sendHrdcWhatsApp(id, v, w.o), { kind: "sent" });
  assert.equal(w.calls.length, 1);
  assert.equal(w.calls[0].template_name, "hrdc_grant_reminder");
  const sent = JSON.stringify(w.calls[0]);
  for (const s of ["Kim Yeng", "AI Business Professional", "05 Jan 2099"])
    assert.ok(sent.includes(s), s);
  assert.ok(sent.includes(phone.slice(1)));
  const m = await db()`
    SELECT m.status, m.sent_by_user_id FROM conversation_message m
    JOIN conversation c ON c.id = m.conversation_id
    WHERE c.person_id = ${personId} AND c.external_thread_id = ${phone.slice(1)}`;
  assert.equal(m.length, 1);
  assert.equal(m[0].status, "sent");
  assert.equal(m[0].sent_by_user_id, v.id);
});

it("WhatsApp: no number, no email sent yet, or a number on another person sends nothing", async () => {
  const v = await newUser("sales");
  const w = wati();
  const noPhone = await setup();
  await send(noPhone.id, v);
  assert.equal((await sendHrdcWhatsApp(noPhone.id, v, w.o)).kind, "invalid");

  const notYet = await setup({ phone: phoneNo() });
  assert.equal((await sendHrdcWhatsApp(notYet.id, v, w.o)).kind, "invalid");

  const phone = phoneNo();
  const taken = await setup({ phone });
  await send(taken.id, v);
  await db()`
    INSERT INTO conversation (person_id, channel, external_thread_id)
    VALUES (${await newPerson("Someone Else")}, 'whatsapp', ${phone.slice(1)})`;
  assert.equal((await sendHrdcWhatsApp(taken.id, v, w.o)).kind, "invalid");
  assert.equal(
    (await sendHrdcWhatsApp(taken.id, await newUser("marketing"), w.o)).kind,
    "forbidden",
  );
  assert.equal(w.calls.length, 0);
});

it("the email names the programme as HRD Corp does, not by our course name", async () => {
  const sales = await newUser("sales");
  const d = await setup();
  await db()`
    UPDATE course SET name_en = 'AI Agentic Automation Certification',
                      hrdc_programme_code = '10001792454' WHERE id = ${d.courseId}`;
  const draft = await hrdcEmailDraft(d.id, sales);
  assert.ok(draft.kind === "ok");
  assert.equal(draft.fields.programmeCode, "10001792454");
  assert.equal(draft.fields.programme, "AI Agentic Automation");
  // A code we have no title for keeps the course name.
  await db()`UPDATE course SET hrdc_programme_code = '999' WHERE id = ${d.courseId}`;
  const other = await hrdcEmailDraft(d.id, sales);
  assert.ok(other.kind === "ok");
  assert.equal(other.fields.programme, "AI Agentic Automation Certification");
});

it("email: no IC or passport number gets out, however it is written", async () => {
  const v = await newUser("sales");
  const { id } = await setup();
  const tries: Record<string, string>[] = [
    "Tan 900101 14 5678",
    "Tan 900101 - 14 - 5678",
    "Tan 900101\u201314\u20135678",
    "Tan 900101145678",
    "Tan A12345678",
  ].map((participants) => ({ participants }));
  tries.push(
    { name: "Tan 900101 14 5678" },
    { programme: "AI 900101-14-5678" },
    { programmeCode: "900101-14-5678" },
  );
  for (const fields of tries) {
    const r = resend();
    assert.equal(
      (await send(id, v, r, { fields })).kind,
      "invalid",
      JSON.stringify(fields),
    );
    assert.equal(r.calls.length, 0);
  }
});

it("WhatsApp: not once the date has passed or the deal is closed", async () => {
  const v = await newUser("sales");
  const { id } = await setup({ phone: phoneNo() });
  await send(id, v);
  const w = wati();
  await db()`UPDATE deal SET hrdc_deadline_date = '2020-01-01' WHERE id = ${id}`;
  assert.equal((await sendHrdcWhatsApp(id, v, w.o)).kind, "invalid");
  const [reason] = await db()`SELECT id FROM lost_reason LIMIT 1`;
  await db()`
    UPDATE deal SET hrdc_deadline_date = '2099-01-05', stage = 'lost',
                    lost_at = now(), lost_reason_id = ${reason.id}
    WHERE id = ${id}`;
  assert.equal((await sendHrdcWhatsApp(id, v, w.o)).kind, "invalid");
  assert.equal(w.calls.length, 0);
});

it("brochure: the deal's own class only; with no class on the deal, its participants'", async () => {
  const v = await newUser("finance");
  const { id, courseId, classId, personId } = await setup();
  const other = await newClass({ courseId, startOffsetDays: 3 });
  const missing = async () => {
    const d = await hrdcEmailDraft(id, v);
    assert.ok(d.kind === "ok");
    return d.missing;
  };
  assert.deepEqual(await missing(), []);
  // Another date of the same course: its own brochure is asked for.
  await db()`UPDATE deal SET class_id = ${other} WHERE id = ${id}`;
  assert.deepEqual(await missing(), ["the brochure of this class"]);
  await db()`UPDATE deal SET class_id = NULL WHERE id = ${id}`;
  assert.deepEqual(await missing(), ["a class on this deal, for its brochure"]);
  await db()`
    INSERT INTO enrolment (person_id, class_id, deal_id, status, funding_type)
    VALUES (${personId}, ${classId}, ${id}, 'payment_pending', 'hrdc')`;
  assert.deepEqual(await missing(), []);
  const keys: string[] = [];
  await send(id, v, resend(), {
    read: async (k) => {
      keys.push(k);
      return PDF;
    },
  });
  assert.ok(keys.includes(`class/${classId}/b`));
});
