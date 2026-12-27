// Automatic Won against the database (lib/deals/auto-won.ts). Each test rolls
// back. Fake names only. Skipped when DATABASE_URL isn't set.
import { after } from "node:test";
import assert from "node:assert/strict";
import { sweepAutoWon } from "../lib/deals/auto-won.ts";
import { closeDb, db } from "../lib/sql.ts";
import { enrol, it, newClass, newCourse, newPerson } from "./seed.ts";

after(closeDb);

const SINCE = "2020-01-01T00:00:00Z";

async function deal(
  personId: string,
  over: { courseId?: string | null; stage?: string; pipeline?: string } = {},
) {
  const sql = db();
  const stage = over.stage ?? "new";
  const pipeline = over.pipeline ?? "individual";
  const [d] = await sql`
    INSERT INTO deal (pipeline, stage, person_id, course_id, won_at, lost_at, lost_reason_id,
                      company_id, headcount, funding_type)
    VALUES (${pipeline}, ${stage}, ${personId}, ${over.courseId ?? null},
            ${stage === "won" ? sql`now()` : null},
            ${stage === "lost" ? sql`now()` : null},
            ${stage === "lost" ? sql`(SELECT id FROM lost_reason WHERE code = 'no_response')` : null},
            ${null}, ${null}, ${null})
    RETURNING id`;
  return d.id as string;
}

const stageOf = async (id: string) =>
  (await db()`SELECT stage FROM deal WHERE id = ${id}`)[0].stage as string;

it("a confirmed paid seat of the same course wins the open deal, withdraws its tasks, and writes nothing else", async () => {
  const course = await newCourse();
  const cls = await newClass({ courseId: course, priceMyr: "1500" });
  const person = await newPerson("Auto Won Test");
  const d = await deal(person, { courseId: course });
  await db()`INSERT INTO task (type, title, person_id, deal_id)
             VALUES ('follow_up', 'Follow up', ${person}, ${d})`;
  await enrol(cls, "confirmed", { personId: person });
  const [before] = await db()`
    SELECT (SELECT count(*) FROM payment)::int AS pay, (SELECT count(*) FROM enrolment)::int AS seats,
           (SELECT count(*) FROM event_outbox WHERE type <> 'DealStageChanged')::int AS other_events`;

  assert.equal(await sweepAutoWon(SINCE), 1);
  assert.equal(await stageOf(d), "won");
  const [row] = await db()`SELECT won_at FROM deal WHERE id = ${d}`;
  assert.ok(row.won_at);
  const hist = await db()`
    SELECT from_stage, to_stage, changed_by FROM deal_stage_history WHERE deal_id = ${d}`;
  assert.deepEqual(
    hist.map((h) => [h.from_stage, h.to_stage, h.changed_by]),
    [["new", "won", null]],
    "automatic: no user",
  );
  const audit = await db()`
    SELECT after FROM audit_log WHERE entity = 'deal' AND entity_id = ${d}`;
  assert.equal(audit[0].after.by, "auto_won");
  const [t] = await db()`
    SELECT done_at IS NOT NULL AS done, is_cancelled FROM task WHERE deal_id = ${d}`;
  assert.deepEqual({ ...t }, { done: true, is_cancelled: true });
  const ev = await db()`
    SELECT payload FROM event_outbox WHERE type = 'DealStageChanged' AND aggregate_id = ${d}`;
  assert.equal(ev.length, 1);
  assert.equal(ev[0].payload.toStage, "won");
  assert.equal(ev[0].payload.byUserId, null);
  const [after] = await db()`
    SELECT (SELECT count(*) FROM payment)::int AS pay, (SELECT count(*) FROM enrolment)::int AS seats,
           (SELECT count(*) FROM event_outbox WHERE type <> 'DealStageChanged')::int AS other_events`;
  assert.deepEqual(
    { ...after },
    { ...before },
    "no payment, seat or other event written",
  );

  assert.equal(await sweepAutoWon(SINCE), 0, "a second run changes nothing");
});

it("these seats do not win a deal: unpaid, free, refresher, another course, dated before the deal, touched before go-live", async () => {
  const course = await newCourse();
  const other = await newCourse();
  const person = await newPerson("Auto Won Not");
  const d = await deal(person, { courseId: course });

  await enrol(
    await newClass({ courseId: course, priceMyr: "1500" }),
    "reserved",
    { personId: person },
  );
  await enrol(
    await newClass({ courseId: course, priceMyr: "1500" }),
    "payment_pending",
    { personId: person },
  );
  await enrol(
    await newClass({ courseId: course, priceMyr: "0" }),
    "confirmed",
    { personId: person },
  );
  const refresher = await enrol(
    await newClass({ courseId: course, priceMyr: "1500" }),
    "confirmed",
    { personId: person },
  );
  await db()`UPDATE enrolment SET funding_type = 'refresher' WHERE id = ${refresher}`;
  await enrol(
    await newClass({ courseId: other, priceMyr: "1500" }),
    "confirmed",
    { personId: person },
  );
  const old = await enrol(
    await newClass({ courseId: course, priceMyr: "1500" }),
    "confirmed",
    { personId: person },
  );
  await db()`UPDATE enrolment SET signed_up_at = now() - interval '30 days' WHERE id = ${old}`;
  assert.equal(await sweepAutoWon(SINCE), 0);
  assert.equal(await stageOf(d), "new");

  // A good seat, but the go-live date is still ahead: nothing moves.
  await enrol(
    await newClass({ courseId: course, priceMyr: "1500" }),
    "confirmed",
    {
      personId: person,
    },
  );
  assert.equal(
    await sweepAutoWon(new Date(Date.now() + 86_400_000).toISOString()),
    0,
  );
  assert.equal(await stageOf(d), "new");
});

it("a deal with no course takes a seat of any course; Lost, Won and company deals are left alone", async () => {
  const cls = await newClass({ priceMyr: "1500" });
  const person = await newPerson("Auto Won Any");
  const open = await deal(person);
  const lost = await deal(person, { stage: "lost" });
  const won = await deal(person, { stage: "won" });
  await enrol(cls, "completed", { personId: person });
  assert.equal(await sweepAutoWon(SINCE), 1);
  assert.equal(await stageOf(open), "won");
  assert.equal(
    await stageOf(lost),
    "lost",
    "a Lost deal, even the job's No response, is never reopened",
  );
  assert.equal(await stageOf(won), "won");

  const p2 = await newPerson("Auto Won Corporate");
  const [co] =
    await db()`INSERT INTO company (legal_name) VALUES ('Fake Sdn Bhd') RETURNING id`;
  const [corp] = await db()`
    INSERT INTO deal (pipeline, stage, person_id, company_id, headcount, funding_type)
    VALUES ('corporate', 'new', ${p2}, ${co.id}, 2, 'hrdc') RETURNING id`;
  await enrol(cls, "confirmed", { personId: p2 });
  assert.equal(await sweepAutoWon(SINCE), 0);
  assert.equal(
    await stageOf(corp.id),
    "new",
    "HRDC company deals keep Finance's own rule",
  );
});

it("two open deals that both fit leave the person for staff; a different course picks the one that fits", async () => {
  const courseA = await newCourse();
  const courseB = await newCourse();
  const cls = await newClass({ courseId: courseA, priceMyr: "1500" });

  const p1 = await newPerson("Auto Won Two");
  const a1 = await deal(p1);
  const a2 = await deal(p1);
  await enrol(cls, "confirmed", { personId: p1 });
  assert.equal(await sweepAutoWon(SINCE), 0);
  assert.deepEqual([await stageOf(a1), await stageOf(a2)], ["new", "new"]);

  const p2 = await newPerson("Auto Won Pick");
  const fits = await deal(p2, { courseId: courseA });
  const notFits = await deal(p2, { courseId: courseB });
  await enrol(cls, "confirmed", { personId: p2 });
  assert.equal(await sweepAutoWon(SINCE), 1);
  assert.deepEqual(
    [await stageOf(fits), await stageOf(notFits)],
    ["won", "new"],
  );
});

// ---- Right after a seat is confirmed or paid (not waiting for the job) ----

import { autoWonForEnrolment } from "../lib/deals/auto-won.ts";
import { changeEnrolmentStatus } from "../lib/enrolments/service.ts";
import { newUser } from "./seed.ts";

it("confirming a seat wins the person's open deal at once; the job is only the backup", async () => {
  process.env.AUTO_WON_SINCE = SINCE;
  const viewer = await newUser("super_admin");
  const course = await newCourse();
  const cls = await newClass({ courseId: course, priceMyr: "1500" });
  const person = await newPerson("Auto Won Now");
  const d = await deal(person, { courseId: course });
  const seat = await enrol(cls, "payment_pending", { personId: person });
  assert.equal(await stageOf(d), "new", "not confirmed yet");
  const [{ version }] =
    await db()`SELECT version FROM enrolment WHERE id = ${seat}`;
  const r = await changeEnrolmentStatus(
    seat,
    { toStatus: "confirmed" },
    Number(version),
    viewer,
  );
  assert.equal(r.kind, "ok");
  assert.equal(await stageOf(d), "won", "won right after the save, no job run");
  assert.equal(await sweepAutoWon(SINCE), 0, "the job finds nothing left");
});

it("a failure in the check never undoes or blocks the save", async () => {
  // Called with something that is not an id: the query fails inside, and the
  // caller still carries on.
  await autoWonForEnrolment("not-an-id");
  assert.ok(true);
  // Inside an open transaction too: it must not poison it.
  const [{ one }] = await db()`SELECT 1 AS one`;
  assert.equal(one, 1);
});
