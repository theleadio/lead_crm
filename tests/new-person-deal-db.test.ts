// "New deal" for someone not in the CRM yet (lib/deals/new-person-deal.ts):
// the person and the deal together, or neither. Fake names and numbers only.
import { after } from "node:test";
import assert from "node:assert/strict";
import { createDealWithNewPerson } from "../lib/deals/new-person-deal.ts";
import { closeDb, db } from "../lib/sql.ts";
import { it, newCourse, newPerson, newUser } from "./seed.ts";

after(closeDb);

const counts = async () => {
  const [r] = await db()`
    SELECT (SELECT count(*) FROM person)::int AS people,
           (SELECT count(*) FROM deal)::int AS deals,
           (SELECT count(*) FROM event_outbox)::int AS events`;
  return { ...r };
};

const body = (over: Record<string, unknown> = {}) =>
  ({
    pipeline: "individual",
    newPerson: {
      fullName: "Fake Newcomer",
      email: "newcomer@example.test",
      phone: "+60 12-345 6789",
      preferredLanguage: "en",
    },
    ...over,
  }) as never;

it("creates the person and the deal together, with no message, event or consent", async () => {
  const viewer = await newUser("sales");
  const course = await newCourse();
  const before = await counts();
  const r = await createDealWithNewPerson(body({ courseId: course }), viewer);
  assert.equal(r.kind, "created");
  const after = await counts();
  assert.equal(after.people, before.people + 1);
  assert.equal(after.deals, before.deals + 1);
  assert.equal(after.events, before.events, "no event, so no message");
  const [row] = await db()`
    SELECT p.full_name, p.email, d.stage, d.pipeline, d.person_id = p.id AS same
    FROM deal d JOIN person p ON p.id = d.person_id
    WHERE p.email = 'newcomer@example.test'`;
  assert.deepEqual(
    { ...row },
    {
      full_name: "Fake Newcomer",
      email: "newcomer@example.test",
      stage: "new",
      pipeline: "individual",
      same: true,
    },
  );
  assert.equal(
    (
      await db()`SELECT count(*)::int AS n FROM consent c
                 JOIN person p ON p.id = c.person_id WHERE p.email = 'newcomer@example.test'`
    )[0].n,
    0,
    "no marketing consent is given by adding someone",
  );
});

it("the same email, or the same phone written another way, offers that person and creates nothing", async () => {
  const viewer = await newUser("sales");
  const existing = await newPerson("Fake Existing", "+60 19-888 7777");
  await db()`UPDATE person SET email = 'old.owner@example.test', phone_e164 = '+60198887777' WHERE id = ${existing}`;
  const before = await counts();

  const byEmail = await createDealWithNewPerson(
    body({
      newPerson: {
        fullName: "Someone Else",
        email: "Old.Owner@Example.test",
        preferredLanguage: "en",
      },
    }),
    viewer,
  );
  assert.equal(byEmail.kind, "duplicate");
  assert.equal(byEmail.kind === "duplicate" && byEmail.existing.id, existing);

  for (const phone of ["0198887777", "019-888 7777", "+6019 8887777"]) {
    const byPhone = await createDealWithNewPerson(
      body({
        newPerson: {
          fullName: "Someone Else",
          phone,
          preferredLanguage: "en",
        },
      }),
      viewer,
    );
    assert.equal(byPhone.kind, "duplicate", phone);
    assert.equal(byPhone.kind === "duplicate" && byPhone.existing.id, existing);
  }
  assert.deepEqual(await counts(), before, "no second person, no deal");
});

it("a deal that is refused takes the new person with it", async () => {
  const viewer = await newUser("sales");
  const before = await counts();
  const r = await createDealWithNewPerson(
    body({ courseId: "00000000-0000-4000-8000-000000000000" }),
    viewer,
  );
  assert.equal(r.kind, "invalid");
  assert.deepEqual(await counts(), before, "both or neither");
});

it("someone who may not add people on the People screen may not add one here", async () => {
  const partTime = await newUser("part_time");
  const before = await counts();
  const r = await createDealWithNewPerson(body(), partTime);
  assert.equal(r.kind, "no_person_rights");
  assert.deepEqual(await counts(), before);
});

it("two presses one after the other make one person and one deal", async () => {
  const viewer = await newUser("sales");
  const before = await counts();
  const first = await createDealWithNewPerson(body(), viewer);
  const second = await createDealWithNewPerson(body(), viewer);
  assert.equal(first.kind, "created");
  assert.equal(second.kind, "duplicate");
  const after = await counts();
  assert.equal(after.people, before.people + 1);
  assert.equal(after.deals, before.deals + 1);
});

// ---- Add someone to a class (lib/people/with-new-person.ts, enrolments) ----

import { createEnrolment } from "../lib/enrolments/service.ts";
import { withNewPerson } from "../lib/people/with-new-person.ts";
import { enrol, newClass } from "./seed.ts";

const seatFor = (
  viewer: Awaited<ReturnType<typeof newUser>>,
  classId: string,
) =>
  withNewPerson(
    {
      fullName: "Fake Seat Holder",
      email: "seat.holder@example.test",
      phone: "+60 11-222 3333",
      preferredLanguage: "en",
    },
    viewer,
    (personId) =>
      createEnrolment(
        { personId, classId, status: "reserved", payerType: "self" },
        viewer,
      ),
    (r) => r.kind === "created",
  );

it("adds the person and their seat together", async () => {
  const viewer = await newUser("operations");
  const cls = await newClass({ capacity: 5, priceMyr: "1500" });
  const r = await seatFor(viewer, cls);
  assert.equal(r.kind === "made" && r.result.kind, "created");
  const [row] = await db()`
    SELECT p.full_name, e.status FROM enrolment e JOIN person p ON p.id = e.person_id
    WHERE e.class_id = ${cls}`;
  assert.deepEqual(
    { ...row },
    { full_name: "Fake Seat Holder", status: "reserved" },
  );
});

it("a full class takes no seat and leaves no new person behind", async () => {
  const viewer = await newUser("operations");
  const cls = await newClass({ capacity: 1, priceMyr: "1500" });
  await enrol(cls, "confirmed");
  const before = await counts();
  const r = await seatFor(viewer, cls);
  assert.equal(r.kind === "made" && r.result.kind, "no_seats");
  assert.deepEqual(await counts(), before, "both or neither");
});

it("a known email or phone offers that person and adds no seat", async () => {
  const viewer = await newUser("operations");
  const cls = await newClass({ capacity: 5, priceMyr: "1500" });
  const known = await newPerson("Fake Known");
  await db()`UPDATE person SET phone_e164 = '+60112223333' WHERE id = ${known}`;
  const before = await counts();
  const r = await seatFor(viewer, cls);
  assert.equal(r.kind, "person_duplicate");
  assert.equal(r.kind === "person_duplicate" && r.existing.id, known);
  assert.deepEqual(await counts(), before);
});

// ---- New enquiry (POST /api/enquiries with newPerson) ----

import { createEnquiry } from "../lib/enquiries/create.ts";

const enquiryFor = (
  viewer: Awaited<ReturnType<typeof newUser>>,
  subject: string,
) =>
  withNewPerson(
    {
      fullName: "Fake Caller",
      phone: "+60 13-444 5555",
      preferredLanguage: "en",
    },
    viewer,
    (personId) =>
      createEnquiry(
        {
          personId,
          channel: "phone",
          category: "price",
          subject,
          priority: "normal",
        } as never,
        viewer,
        new Set(),
      ),
    (r) => r.kind === "ok",
  );

it("an enquiry for someone new makes the person and the enquiry together", async () => {
  const viewer = await newUser("super_admin");
  const r = await enquiryFor(viewer, "How much is AIM?");
  assert.equal(r.kind === "made" && r.result.kind, "ok");
  const [row] = await db()`
    SELECT p.full_name FROM enquiry e JOIN person p ON p.id = e.person_id
    WHERE p.phone_e164 = '+60134445555'`;
  assert.equal(row.full_name, "Fake Caller");
});

it("an enquiry that is refused leaves no new person behind", async () => {
  const viewer = await newUser("super_admin");
  const before = await counts();
  const r = await enquiryFor(viewer, "   ");
  assert.equal(r.kind === "made" && r.result.kind, "invalid");
  assert.deepEqual(await counts(), before);
});
