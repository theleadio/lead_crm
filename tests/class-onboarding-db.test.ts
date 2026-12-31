// Class onboarding emails (lib/classes/onboarding.ts): who can be sent one,
// that nobody gets two, that it stays off until switched on, and that nothing
// goes for a past or cancelled class. Resend is faked: no email leaves.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import {
  loadOnboarding,
  saveWording,
  sendOnboarding,
  sendTest,
  setOnboardingOn,
  sendReminders,
  setReminder,
  sendAutomatic,
  setAutomatic,
  emailConfirmedSeat,
  sendConfirmations,
  setConfirmation,
  type Deps,
} from "../lib/classes/onboarding.ts";
import { recordResendEvent } from "../lib/sales/email/events.ts";
import {
  fields,
  problems,
  render,
  starter,
} from "../lib/classes/onboarding-text.ts";
import { ROLES, type Role, type Viewer } from "../lib/auth/permissions.ts";
import {
  afterCommit,
  closeDb,
  db,
  rollbackAfter,
  withTransaction,
} from "../lib/sql.ts";

after(closeDb);

const it = (name: string, fn: () => Promise<void>) =>
  test(name, { skip: !process.env.DATABASE_URL && "no DATABASE_URL" }, () =>
    rollbackAfter(fn),
  );

const WORDING = {
  subject: "Before {{course}}",
  body: "Hi {{name}},\n\n{{date}} at {{venue}}",
};

function mail(status = 200) {
  const calls: { url: string; body: unknown }[] = [];
  const deps: Deps = {
    env: { RESEND_API_KEY: "test", EMAIL_FROM: "LEAD <hi@lead.test>" },
    fetchImpl: (async (url: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string);
      calls.push({ url, body });
      return new Response(
        JSON.stringify({
          data: Array.isArray(body)
            ? body.map((_, i) => ({ id: `r${i}` }))
            : [],
        }),
        { status },
      );
    }) as typeof fetch,
  };
  const to = () =>
    calls.flatMap((c) =>
      (Array.isArray(c.body) ? c.body : [c.body]).map(
        (m) => (m as { to: string[] }).to[0],
      ),
    );
  return { calls, deps, to };
}

async function newUser(role: Role = "super_admin"): Promise<Viewer> {
  const [u] = await db()`
    INSERT INTO app_user (email, full_name, role_code)
    VALUES (${`${crypto.randomUUID()}@lead.test`}, 'Staff', ${role})
    RETURNING id`;
  return { id: u.id, role };
}

async function newClass(days = 7, status = "open"): Promise<string> {
  const [course] = await db()`
    INSERT INTO course (code, name_en, track, duration_days)
    VALUES (${`T-${crypto.randomUUID()}`}, 'Test course', 'workshop', 1)
    RETURNING id`;
  const [c] = await db()`
    INSERT INTO class (course_id, code, start_date, end_date, language, mode,
                       venue_name, venue_address, city, capacity, status,
                       is_public)
    VALUES (${course.id}, ${`C-${crypto.randomUUID()}`},
            (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date + ${days}::int,
            (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date + ${days}::int,
            'en', 'in_person', 'LEAD Training Centre', '1 Jalan Test',
            'Kuala Lumpur', 200, ${status}, false)
    RETURNING id`;
  return c.id as string;
}

async function seat(
  classId: string,
  email: string | null,
  status = "confirmed",
  sheetPayment: string | null = null,
): Promise<string> {
  const [p] = await db()`
    INSERT INTO person (full_name, email) VALUES ('Test Student', ${email})
    RETURNING id`;
  const [e] = await db()`
    INSERT INTO enrolment (person_id, class_id, status, sheet_payment)
    VALUES (${p.id}, ${classId}, ${status}, ${sheetPayment}) RETURNING id`;
  return e.id as string;
}

async function send(
  classId: string,
  viewer: Viewer,
  m: ReturnType<typeof mail>,
) {
  await saveWording(classId, WORDING, viewer);
  const data = await loadOnboarding(classId, viewer);
  return sendOnboarding(
    classId,
    WORDING,
    data!.recipients.map((r) => r.enrolmentId),
    viewer,
    m.deps,
  );
}

const address = () => `${crypto.randomUUID()}@student.test`;

it("is off until a super admin switches it on; a test goes only to yourself", async () => {
  const viewer = await newUser();
  const id = await newClass();
  await seat(id, address());
  const m = mail();
  const off = await send(id, viewer, m);
  assert.equal(off.ok, false);
  assert.equal(m.calls.length, 0);

  const t = await sendTest(id, WORDING, viewer, m.deps);
  assert.ok(t.ok);
  assert.deepEqual(m.to(), [t.to]);

  const ops = await newUser("operations");
  assert.equal((await setOnboardingOn(true, ops)).ok, false);
  assert.equal((await setOnboardingOn(true, viewer)).ok, true);
  assert.equal((await loadOnboarding(id, viewer))!.on, true);
});

it("sends to confirmed seats only, once each, and records it", async () => {
  const viewer = await newUser();
  await setOnboardingOn(true, viewer);
  const id = await newClass();
  const a = address();
  const hrdc = address();
  const first = await seat(id, a);
  await seat(id, address());
  await seat(id, address());
  await seat(id, hrdc, "payment_pending", "hrdc_approved");
  await seat(id, address(), "payment_pending");
  await seat(id, address(), "cancelled");
  await seat(id, null);

  const before = await loadOnboarding(id, viewer);
  assert.equal(before!.unconfirmed, 2);
  assert.deepEqual(before!.recipients.map((r) => r.state).sort(), [
    "no_email",
    "ready",
    "ready",
    "ready",
  ]);

  const m = mail();
  assert.deepEqual(await send(id, viewer, m), {
    ok: true,
    sent: 3,
    failed: 0,
    unsure: 0,
  });
  assert.equal(m.to().length, 3);
  assert.ok(m.to().includes(a) && !m.to().includes(hrdc));

  // Again: nobody is left.
  assert.equal((await send(id, viewer, m)).ok, false);
  assert.equal(m.to().length, 3);
  // Cancelled and booked again: a new seat, but this address has had it.
  const [old] = await db()`
    UPDATE enrolment SET status = 'cancelled' WHERE id = ${first}
    RETURNING person_id`;
  await db()`
    INSERT INTO enrolment (person_id, class_id, status)
    VALUES (${old.person_id}, ${id}, 'confirmed')`;
  assert.ok(
    (await loadOnboarding(id, viewer))!.recipients.some(
      (r) => r.state === "same_email",
    ),
  );
  assert.equal((await send(id, viewer, m)).ok, false);
  const [n] = await db()`
    SELECT count(*)::int AS n FROM onboarding_email
    WHERE class_id = ${id} AND status = 'sent' AND resend_id IS NOT NULL`;
  assert.equal(n.n, 3);
});

it("sends only to the ticked seats; the others can be sent later", async () => {
  const viewer = await newUser();
  await setOnboardingOn(true, viewer);
  const id = await newClass();
  const a = address();
  const b = address();
  const first = await seat(id, a);
  const second = await seat(id, b);
  const pending = await seat(id, address(), "payment_pending");
  await saveWording(id, WORDING, viewer);

  // A seat that isn't confirmed is refused even when asked for.
  const m = mail();
  assert.deepEqual(
    await sendOnboarding(id, WORDING, [first, pending], viewer, m.deps),
    { ok: true, sent: 1, failed: 0, unsure: 0 },
  );
  assert.deepEqual(m.to(), [a]);
  const state = async () =>
    Object.fromEntries(
      (await loadOnboarding(id, viewer))!.recipients.map((r) => [
        r.enrolmentId,
        r.state,
      ]),
    );
  assert.deepEqual(await state(), { [first]: "sent", [second]: "ready" });

  assert.ok((await sendOnboarding(id, WORDING, [second], viewer, m.deps)).ok);
  assert.deepEqual(m.to(), [a, b]);
});

it("shows delivered, opened and clicked from Resend's webhook", async () => {
  const viewer = await newUser();
  await setOnboardingOn(true, viewer);
  const id = await newClass();
  await seat(id, address());
  assert.ok((await send(id, viewer, mail())).ok);
  const [row] = await db()`
    SELECT resend_id FROM onboarding_email WHERE class_id = ${id}`;
  const seen = async () =>
    (await loadOnboarding(id, viewer))!.recipients[0].seen;
  assert.equal(await seen(), null);
  const event = (type: string) =>
    recordResendEvent(`msg_${crypto.randomUUID()}`, {
      type,
      data: { email_id: row.resend_id },
    });
  for (const [type, want] of [
    ["email.delivered", "delivered"],
    ["email.clicked", "clicked"],
    // A later open never takes "clicked" away.
    ["email.opened", "clicked"],
  ]) {
    assert.equal(await event(type), "recorded");
    assert.equal(await seen(), want);
  }
});

it("a refusal can be sent again; no answer is never sent again", async () => {
  const viewer = await newUser();
  await setOnboardingOn(true, viewer);
  const id = await newClass();
  await seat(id, address());

  assert.deepEqual(await send(id, viewer, mail(429)), {
    ok: true,
    sent: 0,
    failed: 1,
    unsure: 0,
  });
  assert.equal(
    (await loadOnboarding(id, viewer))!.recipients[0].state,
    "failed",
  );
  assert.deepEqual(await send(id, viewer, mail(500)), {
    ok: true,
    sent: 0,
    failed: 0,
    unsure: 1,
  });
  const m = mail();
  assert.equal((await send(id, viewer, m)).ok, false);
  assert.equal(m.calls.length, 0);
});

it("one bad address fails alone, and a new student gets only their own", async () => {
  const viewer = await newUser();
  await setOnboardingOn(true, viewer);
  const id = await newClass();
  const bad = address();
  await seat(id, address());
  await seat(id, bad);
  await seat(id, address());
  // As Resend does: any batch, or the one email, with the bad address is 422.
  const m = mail();
  const real = m.deps.fetchImpl!;
  m.deps.fetchImpl = (async (url: string, init: RequestInit) =>
    String(init.body).includes(bad)
      ? new Response("{}", { status: 422 })
      : real(url, init)) as typeof fetch;
  assert.deepEqual(await send(id, viewer, m), {
    ok: true,
    sent: 2,
    failed: 1,
    unsure: 0,
  });
  const late = address();
  await seat(id, late);
  const next = mail();
  await send(id, viewer, next);
  assert.deepEqual(next.to().sort(), [bad, late].sort());
});

it("a bounce shows on the class, and only a corrected address is sent again", async () => {
  const viewer = await newUser();
  await setOnboardingOn(true, viewer);
  const id = await newClass();
  await seat(id, address());
  await send(id, viewer, mail());
  const [row] = await db()`
    UPDATE onboarding_email SET resend_id = ${crypto.randomUUID()}
    WHERE class_id = ${id} RETURNING resend_id, person_id`;
  const event = { type: "email.bounced", data: { email_id: row.resend_id } };
  assert.equal(await recordResendEvent("evt-1", event), "recorded");
  const data = await loadOnboarding(id, viewer);
  assert.equal(data!.recipients[0].state, "bounced");
  const m = mail();
  assert.equal((await send(id, viewer, m)).ok, false);
  const fixed = address();
  await db()`UPDATE person SET email = ${fixed} WHERE id = ${row.person_id}`;
  assert.equal((await send(id, viewer, m)).ok, true);
  assert.deepEqual(m.to(), [fixed]);
});

it("a class over 100 goes in batches", async () => {
  const viewer = await newUser();
  await setOnboardingOn(true, viewer);
  const id = await newClass();
  for (let i = 0; i < 101; i++) await seat(id, address());
  const m = mail();
  const r = await send(id, viewer, m);
  assert.deepEqual(r, { ok: true, sent: 101, failed: 0, unsure: 0 });
  assert.deepEqual(
    m.calls.map((c) => (c.body as unknown[]).length),
    [100, 1],
  );
});

it("operations can test and send; the test is theirs; other roles can't", async () => {
  const admin = await newUser();
  await setOnboardingOn(true, admin);
  const ops = await newUser("operations");
  const id = await newClass();
  const s = await seat(id, address());
  const [u] = await db()`SELECT email FROM app_user WHERE id = ${ops.id}`;
  const w = {
    subject: "Before {{course}}",
    body: '<p><a href="https://x.test/c?email={{email}}">Join</a></p>',
  };
  const m = mail();
  assert.equal((await sendTest(id, w, ops, m.deps)).ok, true);
  assert.deepEqual(m.to(), [u.email]);
  const sent = m.calls[0].body as { html: string };
  assert.ok(sent.html.includes(`?email=${encodeURIComponent(u.email)}`));
  for (const role of ROLES.filter(
    (r) => r !== "super_admin" && r !== "operations",
  )) {
    const other = await newUser(role);
    assert.equal((await sendTest(id, w, other, m.deps)).ok, false, role);
    assert.equal(
      (await sendOnboarding(id, w, [s], other, m.deps)).ok,
      false,
      role,
    );
  }
  assert.equal(m.calls.length, 1);
  await saveWording(id, w, ops);
  assert.equal((await sendOnboarding(id, w, [s], ops, m.deps)).ok, true);
  assert.equal(m.calls.length, 2);
});

it("sends nothing for a past, cancelled or completed class", async () => {
  const viewer = await newUser();
  await setOnboardingOn(true, viewer);
  for (const [days, status] of [
    [-1, "open"],
    [7, "cancelled"],
    [7, "completed"],
  ] as const) {
    const id = await newClass(days, status);
    await seat(id, address());
    const m = mail();
    assert.equal((await send(id, viewer, m)).ok, false, `${days} ${status}`);
    assert.equal(m.calls.length, 0);
  }
});

it("keeps wording per class, copies it to the next one, and only for operations", async () => {
  const viewer = await newUser();
  await setOnboardingOn(true, viewer);
  const id = await newClass();
  for (const role of ROLES.filter(
    (r) => r !== "super_admin" && r !== "operations",
  )) {
    const other = await newUser(role);
    assert.equal(await loadOnboarding(id, other), null);
    assert.equal((await saveWording(id, WORDING, other)).ok, false);
  }
  await saveWording(id, WORDING, viewer);
  const data = await loadOnboarding(id, viewer);
  assert.equal(data!.saved, true);
  assert.deepEqual(data!.wording, WORDING);

  // Another class of the same course starts from it, but can't send it as is.
  const [next] = await db()`
    INSERT INTO class (course_id, code, start_date, end_date, language, mode,
                       venue_name, venue_address, city, capacity, status,
                       is_public)
    SELECT course_id, ${`C-${crypto.randomUUID()}`}, start_date + 7,
           end_date + 7, language, mode, venue_name, venue_address, city,
           capacity, status, is_public
    FROM class WHERE id = ${id} RETURNING id`;
  const s = await seat(next.id as string, address());
  const copy = await loadOnboarding(next.id as string, viewer);
  assert.equal(copy!.saved, false);
  assert.ok(copy!.copiedFrom);
  assert.deepEqual(copy!.wording, WORDING);
  const m = mail();
  const r = await sendOnboarding(
    next.id as string,
    WORDING,
    [s],
    viewer,
    m.deps,
  );
  assert.equal(r.ok, false);
  assert.equal(m.calls.length, 0);
});

test("a designed email keeps its design and gets each student's address", () => {
  const facts = {
    course: "Claude AI Mastery",
    startDate: "2027-01-09",
    endDate: "2027-01-09",
    startTime: "09:00",
    endTime: "17:00",
    mode: "in_person",
    venueName: "AI365 Hub",
    venueAddress: null,
    onlineUrl: null,
  };
  const body =
    '<!DOCTYPE html><html><head><style>p{}</style></head><body><p>Hi {{name}} &amp; co</p><a href="https://class.thelead.io/x?email={{email}}">Join</a></body></html>';
  const w = { subject: "Before class", body };
  assert.deepEqual(problems(w, facts, "en"), []);
  const m = render(w, facts, "en", "<b>A</b>", "a+b@example.com");
  assert.ok(m.html.startsWith("<!DOCTYPE html>"));
  assert.match(m.html, /\?email=a%2Bb%40example\.com"/);
  assert.ok(!m.html.includes("<b>A</b>"));
  assert.match(m.text, /Join \(https:\/\/class\.thelead\.io\/x\?email=/);
  assert.ok(!m.text.includes("p{}"));
  // Another system's field is refused, not sent as it stands.
  const old = { ...w, body: body.replace("{{email}}", "{{contact.email}}") };
  assert.match(problems(old, facts, "en").join(" "), /contact\.email/);
});

test("unfinished wording is refused; names and links are escaped", () => {
  const facts = {
    course: "Claude <Mastery>",
    startDate: "2027-01-09",
    endDate: "2027-01-09",
    startTime: null,
    endTime: null,
    mode: "in_person",
    venueName: "TBC",
    venueAddress: null,
    onlineUrl: null,
  };
  const wrong = problems(starter("en", "in_person"), facts, "en").join(" ");
  // An address that starts with the venue's name doesn't say it twice.
  const hub = "AI365 Hub, Oval Damansara";
  const twice = {
    ...facts,
    venueName: hub,
    venueAddress: `${hub}, Kuala Lumpur`,
  };
  assert.equal(fields(twice, "en").venue, `${hub}, Kuala Lumpur`);
  assert.match(wrong, /\[\[double brackets\]\]/);
  assert.match(wrong, /no venue/);
  assert.match(wrong, /no start time/);
  const m = render(
    { subject: "{{course}}", body: "Hi {{name}}\n\n- https://thelead.io/x." },
    facts,
    "en",
    "<b>A</b>",
  );
  assert.ok(!m.html.includes("<b>A</b>"));
  assert.match(m.html, /<a href="https:\/\/thelead\.io\/x"/);
});

// The day before the class at `hhmm` Malaysia time, `days` from today.
function dayBefore(days: number, hhmm = "11:00"): Date {
  const myt = new Date(Date.now() + 8 * 3600_000 + (days - 1) * 86_400_000);
  return new Date(`${myt.toISOString().slice(0, 10)}T${hhmm}:00+08:00`);
}

const state = async (id: string, viewer: Viewer, seatId: string) =>
  (await loadOnboarding(id, viewer))!.recipients.find(
    (r) => r.enrolmentId === seatId,
  )!;

const mark = (seatId: string, column: "delivered_at" | "opened_at") =>
  db()`UPDATE onboarding_email SET ${db()(column)} = now()
       WHERE enrolment_id = ${seatId}`;

it("sends again only when asked with the number shown, so never twice", async () => {
  const viewer = await newUser();
  await setOnboardingOn(true, viewer);
  const id = await newClass();
  const s = await seat(id, address());
  await send(id, viewer, mail());
  assert.equal((await state(id, viewer, s)).round, 1);

  const m = mail();
  const ask = (again: Record<string, number>) =>
    sendOnboarding(id, WORDING, [s], viewer, m.deps, again);
  // Ticked without saying "again": nothing.
  assert.equal((await ask({})).ok, false);
  assert.ok((await ask({ [s]: 1 })).ok);
  // The same screen pressed again: it shows 1, the seat is at 2.
  assert.equal((await ask({ [s]: 1 })).ok, false);
  assert.equal(m.calls.length, 1);
  assert.equal((await state(id, viewer, s)).state, "sent");
  // A failed resend leaves them "sent", and can be tried again.
  const bad = mail(422);
  assert.ok(
    (await sendOnboarding(id, WORDING, [s], viewer, bad.deps, { [s]: 2 })).ok,
  );
  const after = await state(id, viewer, s);
  assert.equal(after.state, "sent");
  assert.ok(after.error);
  assert.ok((await ask({ [s]: after.round })).ok);
});

it("reminds non-openers once, the day before from 10:00, when switched on", async () => {
  const viewer = await newUser();
  await setOnboardingOn(true, viewer);
  const id = await newClass(3);
  const a = address();
  const quiet = await seat(id, a);
  const opener = await seat(id, address());
  const unknown = await seat(id, address()); // no delivery recorded
  await send(id, viewer, mail());
  for (const s of [quiet, opener]) await mark(s, "delivered_at");
  await mark(opener, "opened_at");
  const m = mail();
  const run = (now: Date) => sendReminders({ ...m.deps, now });

  assert.equal((await run(dayBefore(3))).sent, 0); // switched off
  assert.ok((await setReminder(id, true, viewer)).ok);
  assert.equal((await loadOnboarding(id, viewer))!.reminder!.on, true);
  assert.equal((await run(dayBefore(3, "09:59"))).sent, 0);
  assert.equal((await run(dayBefore(4))).sent, 0); // the class day
  assert.equal(m.calls.length, 0);

  assert.equal((await run(dayBefore(3, "10:00"))).sent, 1);
  assert.deepEqual(m.to(), [a]);
  const [body] = m.calls[0].body as { subject: string }[];
  assert.match(body.subject, /^Reminder: Before /);
  assert.ok((await state(id, viewer, quiet)).reminded);
  assert.equal((await state(id, viewer, unknown)).reminded, null);
  assert.equal((await run(dayBefore(3, "23:00"))).sent, 0);
  assert.equal(m.calls.length, 1);
});

it("no reminder within 24 hours, after a resend, or with sending off", async () => {
  const viewer = await newUser();
  await setOnboardingOn(true, viewer);
  const id = await newClass(1);
  const s = await seat(id, address());
  await send(id, viewer, mail());
  await mark(s, "delivered_at");
  await setReminder(id, true, viewer);
  const m = mail();
  // Due now (the class is tomorrow), but the email has only just gone.
  const now = new Date();
  const late = dayBefore(1, "23:59") > now ? now : dayBefore(1, "23:59");
  assert.equal((await sendReminders({ ...m.deps, now: late })).sent, 0);

  const other = await newClass(3);
  const t = await seat(other, address());
  await send(other, viewer, mail());
  await mark(t, "delivered_at");
  await setReminder(other, true, viewer);
  await setOnboardingOn(false, viewer);
  assert.equal((await sendReminders({ ...m.deps, now: dayBefore(3) })).sent, 0);
  await setOnboardingOn(true, viewer);
  await sendOnboarding(other, WORDING, [t], viewer, mail().deps, { [t]: 1 });
  await mark(t, "delivered_at");
  assert.equal((await sendReminders({ ...m.deps, now: dayBefore(3) })).sent, 0);
  assert.equal(m.calls.length, 0);
});

it("the reminder switch is for operations, and needs saved wording", async () => {
  const viewer = await newUser();
  const id = await newClass();
  assert.equal((await setReminder(id, true, viewer)).ok, false);
  await saveWording(id, WORDING, viewer);
  assert.equal((await setReminder(id, true, await newUser("sales"))).ok, false);
  assert.ok((await setReminder(id, true, await newUser("operations"))).ok);
});

const event = (type: string, id: string, payload: object, by: string | null) =>
  db()`
    INSERT INTO event_outbox (type, aggregate_type, aggregate_id, payload, created_by)
    VALUES (${type}, 'enrolment', ${id}, ${db().json(payload as never)}, ${by})`;

const SECOND = { subject: "Three days to go", body: "See you, {{name}}" };

async function autoClass(days: number) {
  const viewer = await newUser();
  await setOnboardingOn(true, viewer);
  const id = await newClass(days);
  await saveWording(id, WORDING, viewer);
  await saveWording(id, SECOND, viewer, "second");
  return { viewer, id };
}

const later = (days: number, hour = 11) => {
  const day = new Date(Date.now() + 8 * 3600_000 + days * 86400_000)
    .toISOString()
    .slice(0, 10);
  return new Date(`${day}T${String(hour).padStart(2, "0")}:00:00+08:00`);
};

it("can't switch automatic emails on while a slot is empty, or as operations", async () => {
  const viewer = await newUser();
  const id = await newClass(10);
  assert.equal((await setAutomatic(id, true, viewer)).ok, false);
  await saveWording(id, WORDING, viewer);
  assert.equal((await setAutomatic(id, true, viewer)).ok, false);
  await saveWording(id, SECOND, viewer, "second");
  const ops = await newUser("operations");
  assert.equal((await setAutomatic(id, true, ops)).ok, false);
  assert.equal((await setAutomatic(id, true, viewer)).ok, true);
  // Nor can a slot be emptied once it is on.
  const empty = { subject: "", body: "" };
  assert.equal((await saveWording(id, empty, viewer, "second")).ok, false);
  assert.equal((await setAutomatic(id, false, ops)).ok, true);
});

it("confirms only seats the app confirmed since switching on, once", async () => {
  const { viewer, id } = await autoClass(10);
  const paid = address();
  const added = address();
  const imported = await seat(id, address());
  const a = await seat(id, paid);
  const b = await seat(id, added);
  const waiting = await seat(id, address(), "payment_pending");
  await event("EnrolmentConfirmed", a, {}, null);
  const m = mail();
  assert.equal((await sendConfirmations({ ...m.deps, classId: id })).sent, 0);
  const ops = await newUser("operations");
  assert.equal((await setConfirmation(true, ops)).ok, false);
  assert.equal((await setConfirmation(true, viewer)).ok, true);
  await event("EnrolmentCreated", b, { status: "confirmed" }, viewer.id);
  // An import has no user; a waiting seat isn't confirmed.
  await event("EnrolmentCreated", imported, { status: "confirmed" }, null);
  await event("EnrolmentCreated", waiting, { status: "reserved" }, viewer.id);
  assert.equal((await sendConfirmations({ ...m.deps, classId: id })).sent, 2);
  assert.deepEqual(m.to().sort(), [paid, added].sort());
  assert.equal((await sendConfirmations({ ...m.deps, classId: id })).sent, 0);
  // It doesn't count as the onboarding email.
  const data = await loadOnboarding(id, viewer);
  assert.ok(data!.recipients.every((r) => r.state === "ready"));
});

it("sends the onboarding email 3 days before, at once after that, then a reminder", async () => {
  const { viewer, id } = await autoClass(10);
  const early = address();
  await seat(id, early);
  await setAutomatic(id, true, viewer);
  const m = mail();
  const run = (days: number, hour?: number) =>
    sendAutomatic({ ...m.deps, classId: id, now: later(days, hour) });
  assert.equal((await run(7, 9)).sent, 0);
  assert.equal((await run(7, 10)).sent, 1);
  assert.equal((await run(7, 11)).sent, 0);

  // Signed up the day before: the onboarding email, but no reminder that day.
  const late = address();
  const b = await seat(id, late);
  assert.equal((await run(8)).sent, 1);
  await db()`
    UPDATE onboarding_email SET sent_at = ${later(7)} WHERE enrolment_id <> ${b}
      AND class_id = ${id}`;
  await db()`
    UPDATE onboarding_email SET sent_at = ${later(9, 8)} WHERE enrolment_id = ${b}`;
  assert.equal((await run(9)).sent, 1);
  assert.deepEqual(m.to(), [early, late, early]);
  assert.equal((await run(9, 15)).sent, 0);
  // The older day-before reminder stands down for this class.
  await setReminder(id, true, viewer);
  assert.equal((await sendReminders({ ...m.deps, now: later(9) })).sent, 0);
});

it("lists for WhatsApp those email can't reach", async () => {
  const { viewer, id } = await autoClass(1);
  await seat(id, null);
  await setAutomatic(id, true, viewer);
  const data = await loadOnboarding(id, viewer);
  assert.equal(data!.recipients.filter((r) => r.whatsapp).length, 1);
});

it("sends nothing from inside a transaction that isn't saved yet", async () => {
  const { viewer, id } = await autoClass(10);
  const a = await seat(id, address());
  await setAutomatic(id, true, viewer);
  await event("EnrolmentConfirmed", a, {}, null);
  const m = mail();
  await emailConfirmedSeat(a, m.deps);
  assert.equal(m.calls.length, 0);
});

test(
  "work queued after a commit runs then, and not after a rollback",
  { skip: !process.env.DATABASE_URL && "no DATABASE_URL" },
  async () => {
    const ran: string[] = [];
    const queue = (name: string) =>
      afterCommit(async () => void ran.push(name));
    await withTransaction(async () => {
      assert.equal(queue("saved"), true);
      assert.deepEqual(ran, []);
    });
    await assert.rejects(
      withTransaction(async () => {
        queue("lost");
        throw new Error("undo");
      }),
    );
    assert.equal(queue("outside"), false);
    assert.deepEqual(ran, ["saved"]);
  },
);
