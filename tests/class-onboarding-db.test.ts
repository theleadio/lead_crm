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
  type Deps,
} from "../lib/classes/onboarding.ts";
import { problems, render, starter } from "../lib/classes/onboarding-text.ts";
import { ROLES, type Role, type Viewer } from "../lib/auth/permissions.ts";
import { closeDb, db, rollbackAfter } from "../lib/sql.ts";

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
            'Kuala Lumpur', 20, ${status}, false)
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

it("sends to confirmed and HRDC-approved seats once each, and records it", async () => {
  const viewer = await newUser();
  await setOnboardingOn(true, viewer);
  const id = await newClass();
  const a = address();
  const hrdc = address();
  const first = await seat(id, a);
  await seat(id, address());
  await seat(id, hrdc, "payment_pending", "hrdc_approved");
  await seat(id, address(), "payment_pending");
  await seat(id, address(), "cancelled");
  await seat(id, null);

  const before = await loadOnboarding(id, viewer);
  assert.equal(before!.unconfirmed, 1);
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
  assert.ok(m.to().includes(a) && m.to().includes(hrdc));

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
