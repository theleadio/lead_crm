// Integration test for the ad-lead sweep: opens a deal, then the 24 h / 48 h
// clock. Each test rolls back. Skipped when DATABASE_URL isn't set.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { sweepAdLeads, HOUR } from "../lib/deals/ad-leads.ts";
import { closeDb, db, rollbackAfter } from "../lib/sql.ts";

after(closeDb);

const it = (name: string, fn: () => Promise<void>) =>
  test(name, { skip: !process.env.DATABASE_URL && "no DATABASE_URL" }, () =>
    rollbackAfter(fn),
  );

const SINCE = "2026-12-01T00:00:00Z";

async function adLead(channel: string, formName: string | null, ago: number) {
  const sql = db();
  const [p] = await sql`
    INSERT INTO person (full_name) VALUES ('Ad Lead Test') RETURNING id`;
  const at = new Date(Date.now() - ago * HOUR);
  const [t] = await sql`
    INSERT INTO touchpoint (person_id, channel, occurred_at, form_name, is_first_touch)
    VALUES (${p.id}, ${channel}, ${at}, ${formName}, true) RETURNING id`;
  return { personId: p.id as string, touchId: t.id as string };
}

const dealOf = async (personId: string) =>
  (
    await db()`SELECT id, stage, created_at FROM deal WHERE person_id = ${personId}`
  )[0];

async function age(dealId: string, hours: number) {
  await db()`UPDATE deal SET created_at = now() - ${hours} * interval '1 hour',
               stage_changed_at = now() - ${hours} * interval '1 hour'
             WHERE id = ${dealId}`;
}

it("an ad lead opens one New deal and one follow-up task, once", async () => {
  const { personId } = await adLead("ctwa", null, 1);
  const a = await sweepAdLeads(new Date(), SINCE);
  assert.ok(a.opened >= 1);
  const d = await dealOf(personId);
  assert.equal(d.stage, "new");
  await sweepAdLeads(new Date(), SINCE);
  const deals = await db()`SELECT 1 FROM deal WHERE person_id = ${personId}`;
  assert.equal(deals.length, 1);
  const tasks = await db()`SELECT 1 FROM task WHERE deal_id = ${d.id}`;
  assert.equal(tasks.length, 1);
});

it("a free-event form, or a touch before the switch-on date, opens nothing", async () => {
  const free = await adLead(
    "lead_form",
    "LEAD - Claude Automations - 17 Dec 2026",
    1,
  );
  const old = await adLead("ctwa", null, 24 * 60);
  await sweepAdLeads(new Date(), SINCE);
  assert.equal(await dealOf(free.personId), undefined);
  assert.equal(await dealOf(old.personId), undefined);
});

it("no reply: 2nd task at 24 h, Lost (No response) at 48 h", async () => {
  const { personId } = await adLead("ctwa", null, 1);
  await sweepAdLeads(new Date(), SINCE);
  const d = await dealOf(personId);
  await age(d.id, 25);
  await sweepAdLeads(new Date(), SINCE);
  assert.equal((await dealOf(personId)).stage, "new");
  assert.equal(
    (await db()`SELECT 1 FROM task WHERE deal_id = ${d.id}`).length,
    2,
  );
  await age(d.id, 49);
  await sweepAdLeads(new Date(), SINCE);
  const [lost] = await db()`
    SELECT d.stage, r.code FROM deal d JOIN lost_reason r ON r.id = d.lost_reason_id
    WHERE d.id = ${d.id}`;
  assert.deepEqual({ ...lost }, { stage: "lost", code: "no_response" });
});

it("a reply after the deal opened stops the clock", async () => {
  const { personId } = await adLead("ctwa", null, 1);
  await sweepAdLeads(new Date(), SINCE);
  const d = await dealOf(personId);
  await age(d.id, 49);
  await db()`INSERT INTO message_log (person_id, channel, direction, sent_at)
             VALUES (${personId}, 'whatsapp', 'in', now() - interval '10 hours')`;
  await sweepAdLeads(new Date(), SINCE);
  assert.equal((await dealOf(personId)).stage, "new");
});

it("a deal staff already moved on is not closed", async () => {
  const { personId } = await adLead("ctwa", null, 1);
  await sweepAdLeads(new Date(), SINCE);
  const d = await dealOf(personId);
  await age(d.id, 49);
  await db()`UPDATE deal SET stage = 'engaged' WHERE id = ${d.id}`;
  await sweepAdLeads(new Date(), SINCE);
  assert.equal((await dealOf(personId)).stage, "engaged");
});

it("a lead the job closed who writes again returns to New with a fresh clock", async () => {
  const { personId } = await adLead("ctwa", null, 1);
  await sweepAdLeads(new Date(), SINCE);
  const d = await dealOf(personId);
  await age(d.id, 49);
  await sweepAdLeads(new Date(), SINCE);
  assert.equal((await dealOf(personId)).stage, "lost");
  await db()`INSERT INTO message_log (person_id, channel, direction, sent_at)
             VALUES (${personId}, 'whatsapp', 'in', now() + interval '1 minute')`;
  await sweepAdLeads(new Date(Date.now() + 5 * HOUR), SINCE);
  assert.equal((await dealOf(personId)).stage, "new");
  // Fresh clock: the message that reopened it came before the new clock start.
  await db()`UPDATE message_log SET sent_at = now() - interval '40 hours'
             WHERE person_id = ${personId}`;
  await db()`UPDATE task SET created_at = now() - interval '60 hours'
             WHERE deal_id = ${d.id}`;
  // 30 h later with no further reply, a 2nd task is added again.
  await db()`UPDATE deal SET stage_changed_at = now() - interval '30 hours'
             WHERE id = ${d.id}`;
  await sweepAdLeads(new Date(), SINCE);
  const [{ n }] = await db()`
    SELECT count(*)::int AS n FROM task WHERE deal_id = ${d.id}
      AND title LIKE '%2nd%'`;
  assert.equal(n, 2);
});

it("a deal staff marked Lost is never reopened by a new message", async () => {
  const { personId } = await adLead("ctwa", null, 1);
  await sweepAdLeads(new Date(), SINCE);
  const d = await dealOf(personId);
  await db()`UPDATE deal SET stage = 'lost', lost_at = now() - interval '2 hours',
               lost_reason_id = (SELECT id FROM lost_reason WHERE code = 'no_response')
             WHERE id = ${d.id}`;
  await db()`INSERT INTO deal_stage_history (deal_id, from_stage, to_stage, changed_by)
             VALUES (${d.id}, 'new', 'lost', '00000000-0000-4000-8000-00000000000a')`;
  await db()`INSERT INTO message_log (person_id, channel, direction, sent_at)
             VALUES (${personId}, 'whatsapp', 'in', now())`;
  await sweepAdLeads(new Date(), SINCE);
  assert.equal((await dealOf(personId)).stage, "lost");
});

it("a deal on the HRDC board is never chased or closed by the clock", async () => {
  const { personId, touchId } = await adLead("lead_form", "LEAD - HRDC", 1);
  const [d] = await db()`
    INSERT INTO deal (pipeline, stage, person_id, source_touchpoint_id, headcount, funding_type)
    VALUES ('corporate', 'new', ${personId}, ${touchId}, 1, 'hrdc') RETURNING id`;
  await age(d.id, 49);
  await sweepAdLeads(new Date(), SINCE);
  assert.equal((await dealOf(personId)).stage, "new");
  assert.equal(
    (await db()`SELECT 1 FROM task WHERE deal_id = ${d.id}`).length,
    0,
  );
});
