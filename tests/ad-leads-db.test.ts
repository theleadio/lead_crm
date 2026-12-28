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

async function adLead(
  channel: string,
  formName: string | null,
  ago: number,
  campaignId: string | null = null,
  replied = true,
) {
  const sql = db();
  const [p] = await sql`
    INSERT INTO person (full_name) VALUES ('Ad Lead Test') RETURNING id`;
  const at = new Date(Date.now() - ago * HOUR);
  const [t] = await sql`
    INSERT INTO touchpoint (person_id, channel, occurred_at, form_name,
                            is_first_touch, utm_campaign_id)
    VALUES (${p.id}, ${channel}, ${at}, ${formName}, true, ${campaignId})
    RETURNING id`;
  // Dr Lau's rule: an ad chat waits for the customer's reply to the bot before
  // it becomes an enquiry, and only then a deal. `replied` = that has happened.
  if (channel === "ctwa" && replied) {
    const [c] = await sql`
      INSERT INTO conversation (person_id, channel, external_thread_id)
      VALUES (${p.id}, 'whatsapp', ${`t-${p.id}`}) RETURNING id`;
    await sql`
      INSERT INTO enquiry (person_id, conversation_id, channel, subject)
      VALUES (${p.id}, ${c.id}, 'ctwa', 'Hello')`;
  }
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

const adLeadFromCampaign = (campaignId: string) =>
  adLead("ctwa", null, 1, campaignId);

async function linkCampaign(campaignId: string, price: string | null) {
  const [c] = await db()`SELECT id FROM class LIMIT 1`;
  await db()`UPDATE class SET price_myr = ${price} WHERE id = ${c.id}`;
  await db()`DELETE FROM class_meta_campaign WHERE class_id = ${c.id}
             OR meta_campaign_id = ${campaignId}`;
  await db()`INSERT INTO class_meta_campaign (class_id, meta_campaign_id)
             VALUES (${c.id}, ${campaignId})`;
}

const noteOf = async (dealId: string) =>
  (await db()`SELECT notes FROM task WHERE deal_id = ${dealId}`)[0]?.notes;

it("a chat from a campaign linked to an RM 0 class opens no deal", async () => {
  await linkCampaign("9990001", "0");
  const { personId } = await adLeadFromCampaign("9990001");
  await sweepAdLeads(new Date(), SINCE);
  assert.equal(await dealOf(personId), undefined);
});

it("a campaign linked to a priced class opens a deal with no review note", async () => {
  await linkCampaign("9990002", "2980");
  const { personId } = await adLeadFromCampaign("9990002");
  await sweepAdLeads(new Date(), SINCE);
  const d = await dealOf(personId);
  assert.equal(d.stage, "new");
  assert.equal(await noteOf(d.id), null);
});

it("an unlinked campaign, or a class with no price, opens a deal marked for review", async () => {
  const none = await adLeadFromCampaign("9990003");
  await linkCampaign("9990004", null);
  const blank = await adLeadFromCampaign("9990004");
  await sweepAdLeads(new Date(), SINCE);
  for (const p of [none.personId, blank.personId]) {
    const d = await dealOf(p);
    assert.equal(d.stage, "new");
    assert.match(await noteOf(d.id), /not linked to a priced class/);
  }
});

const SALES_USER = "00000000-0000-4000-8000-000000000001"; // seeded sales user

async function salesTeam(members: string[]) {
  const [team] = await db()`SELECT id FROM team WHERE code = 'sales'`;
  await db()`DELETE FROM team_member WHERE team_id = ${team.id}`;
  for (const u of members)
    await db()`INSERT INTO team_member (team_id, user_id) VALUES (${team.id}, ${u})`;
}

it("the Sales team in Settings owns the new deal and its tasks", async () => {
  await salesTeam([SALES_USER]);
  const { personId } = await adLead("ctwa", null, 1);
  await sweepAdLeads(new Date(), SINCE);
  const d = await dealOf(personId);
  const [deal] = await db()`SELECT owner_user_id FROM deal WHERE id = ${d.id}`;
  assert.equal(deal.owner_user_id, SALES_USER);
  const [task] =
    await db()`SELECT assigned_user_id FROM task WHERE deal_id = ${d.id}`;
  assert.equal(task.assigned_user_id, SALES_USER);
});

it("two members take turns; an empty or inactive Sales team leaves it unowned", async () => {
  const OTHER = "00000000-0000-4000-8000-000000000002";
  // Both members must be active whatever an earlier test left behind (this
  // test rolls back, so the change does not persist).
  await db()`UPDATE app_user SET is_active = true WHERE id IN (${SALES_USER}, ${OTHER})`;
  await salesTeam([SALES_USER, OTHER]);
  // Leads already in the database (the CI seed has some) would be swept in the
  // same pass and take turns too, so two new leads could land on the same
  // member. Sweep them first; then these two are the only ones waiting.
  await sweepAdLeads(new Date(), SINCE);
  const a = await adLead("ctwa", null, 1);
  const b = await adLead("ctwa", null, 1);
  await sweepAdLeads(new Date(), SINCE);
  const owners = await db()`
    SELECT owner_user_id FROM deal WHERE person_id IN (${a.personId}, ${b.personId})`;
  assert.deepEqual(
    owners.map((o) => o.owner_user_id).sort(),
    [SALES_USER, OTHER].sort(),
  );
  await salesTeam([]);
  const c = await adLead("ctwa", null, 1);
  await sweepAdLeads(new Date(), SINCE);
  const d = await dealOf(c.personId);
  assert.equal(d.stage, "new");
  const [deal] = await db()`SELECT owner_user_id FROM deal WHERE id = ${d.id}`;
  assert.equal(deal.owner_user_id, null);
});

it("an ad chat whose customer has not replied to the bot yet opens no deal; once the enquiry exists it does", async () => {
  const { personId } = await adLead("ctwa", null, 1, null, false);
  await sweepAdLeads(new Date(), SINCE);
  assert.equal(await dealOf(personId), undefined);
  const sql = db();
  const [c] = await sql`
    INSERT INTO conversation (person_id, channel, external_thread_id)
    VALUES (${personId}, 'whatsapp', ${`t-${personId}`}) RETURNING id`;
  await sql`
    INSERT INTO enquiry (person_id, conversation_id, channel, subject)
    VALUES (${personId}, ${c.id}, 'ctwa', 'Hello')`;
  await sweepAdLeads(new Date(), SINCE);
  assert.equal((await dealOf(personId)).stage, "new");
});

// Website form touches: a normal post from the Social page and a real ad look
// alike (facebook + fbclid); only the post's own tag tells them apart.
async function webTouch(
  personId: string | null,
  t: Record<string, string | null>,
  ago = 1,
) {
  const sql = db();
  const id =
    personId ??
    (
      await sql`INSERT INTO person (full_name) VALUES ('Web Lead') RETURNING id`
    )[0].id;
  await sql`
    INSERT INTO touchpoint (person_id, channel, occurred_at, utm_source,
                            utm_medium, utm_campaign, utm_content,
                            utm_campaign_id, fbclid, form_name)
    VALUES (${id}, 'web_form', ${new Date(Date.now() - ago * HOUR)},
            ${t.source ?? "facebook"}, ${t.medium ?? null},
            ${t.campaign ?? null}, ${t.content ?? null},
            ${t.campaignId ?? null}, ${t.fbclid ?? "fb.1.x"}, 'register')`;
  return id as string;
}
const POST = { medium: "social", campaign: "social-30dec-claude-1a2b3c" };

it("a sign-up from a normal Social page post opens no ad-lead deal or task", async () => {
  const fb = await webTouch(null, POST);
  const ig = await webTouch(null, { ...POST, source: "instagram" });
  await sweepAdLeads(new Date(), SINCE);
  for (const id of [fb, ig]) {
    assert.equal(await dealOf(id), undefined);
    assert.equal(
      (await db()`SELECT 1 FROM task WHERE person_id = ${id}`).length,
      0,
    );
  }
});

it("real ads on website forms still open one, whatever their tag looks like", async () => {
  const ads = [
    { medium: "paid", campaign: "January" },
    { medium: "Klang Valley", campaign: "social-proof video" },
    { medium: "social", campaign: "January" },
    { medium: null, campaign: null },
    { ...POST, campaignId: "120200000000009" },
    { ...POST, content: "120200000000001" },
  ];
  for (const t of ads) {
    const id = await webTouch(null, t);
    await sweepAdLeads(new Date(), SINCE);
    assert.equal((await dealOf(id))?.stage, "new", JSON.stringify(t));
  }
});

it("someone who came by an ad and later by a post is still an ad lead", async () => {
  const id = await webTouch(null, { medium: "paid", campaign: "January" }, 5);
  await webTouch(id, POST, 1);
  await sweepAdLeads(new Date(), SINCE);
  assert.equal((await dealOf(id)).stage, "new");
});

it("the 24 h and 48 h clock leaves a post's website deal alone", async () => {
  const id = await webTouch(null, POST);
  const [d] = await db()`
    INSERT INTO deal (pipeline, stage, person_id, source_touchpoint_id)
    SELECT 'individual', 'new', person_id, id FROM touchpoint
    WHERE person_id = ${id} RETURNING id`;
  await age(d.id, 49);
  await sweepAdLeads(new Date(), SINCE);
  assert.equal((await dealOf(id)).stage, "new");
  assert.equal(
    (await db()`SELECT 1 FROM task WHERE deal_id = ${d.id}`).length,
    0,
  );
});
