import { socialPostTouchSql } from "../attribution/social-post.ts";
import { writeAudit } from "../audit.ts";
import { raiseEvent } from "../events/raise.ts";
import { nextInTeam, noteAssigned } from "../enquiries/routing.ts";
import { parseWorkshopForm } from "../import/ghl-forms.ts";
import { db, withTransaction } from "../sql.ts";
import { MAIN_NUMBER } from "../whatsapp/numbers.ts";

// Ad leads become deals (Shawn, 22 Dec 2026, ticket "[CRM] Kanban deals
// board, leads come via ads become deals").
//
// An ad lead is a person whose newest touchpoint is a Meta lead form, a
// click-to-WhatsApp chat, or a website form carrying an ad tag (fbclid or a
// Facebook/Instagram utm_source, unless the tag says it is a normal post from
// the Social page: lib/attribution/social-post.ts). Each one without an open deal gets a `new`
// deal and a first follow-up task.
//
// A click-to-WhatsApp chat is a lead only once the customer writes again after
// the first answer (Dr Lau, 27 Dec 2026): the deal waits for the chat's enquiry,
// which the WhatsApp intake opens at that reply (lib/wati/gate.ts). Someone who
// taps the button, gets the bot's reply and never writes again stays in the
// Inbox with no deal and no task. So the 24 h / 24 h / Lost steps below start
// from that reply. Meta forms and website forms are unchanged.
//
// The clock starts when the deal opens. A reply is any inbound WhatsApp or
// email message from that person after that moment.
//   - 24 h without a reply: a second follow-up task.
//   - 48 h without a reply, deal still in `new`: the deal becomes Lost, reason
//     "No response". A deal staff already moved on is left alone.
//   - A lead this job closed who writes again on their own: the deal returns to
//     `new` with a fresh first follow-up task and the clock starts over. A deal
//     staff closed (whatever the reason) is never reopened here.
//
// Free workshop / event sign-ups stay leads only (7 and 11 Dec): a form named
// like a dated free event never opens a deal here, and neither does a chat from
// a campaign linked to a class priced RM 0. A campaign linked to no class, or to
// a class with no price, still opens the deal (a paid campaign must not be
// lost), and its first task carries a note asking staff to check.
//
// Only touches on or after AD_LEADS_SINCE are looked at, so switching this on
// does not open deals for the whole ad history. Unset: the sweep does nothing.
// Runs every 5 minutes from .github/workflows/wati.yml; safe to repeat.

export const FOLLOW_UP_1 = "Ad lead: follow up (1st)";
export const FOLLOW_UP_2 = "Ad lead: follow up again (2nd, no reply in 24 h)";
export const HOUR = 3_600_000;
export const REVIEW_NOTE =
  "Check the ad: its campaign is not linked to a priced class here, so this " +
  "could be a free event. If it is, close the deal (free events are leads only).";

// What the campaign's class says about an ad lead. Pure, so it is tested alone.
export type CampaignClass = { linked: boolean; priceMyr: string | null };
export type CampaignVerdict = "free_event" | "paid" | "unknown";
export function campaignVerdict(c: CampaignClass): CampaignVerdict {
  if (!c.linked || c.priceMyr === null) return "unknown";
  return Number(c.priceMyr) === 0 ? "free_event" : "paid";
}

// What the clock says about one deal. Pure, so the timing is tested alone.
export type ClockStep = "wait" | "second_follow_up" | "lost";
export function clockStep(
  openedAt: Date,
  now: Date,
  replied: boolean,
): ClockStep {
  if (replied) return "wait";
  const age = now.getTime() - openedAt.getTime();
  if (age >= 48 * HOUR) return "lost";
  if (age >= 24 * HOUR) return "second_follow_up";
  return "wait";
}

// Free-event forms never open a deal.
export const isFreeEventForm = (formName: string | null): boolean =>
  !!formName && parseWorkshopForm(formName) !== null;

const adTouch = (sql: ReturnType<typeof db>) => sql`(
  t.channel IN ('lead_form', 'ctwa')
  OR (t.channel = 'web_form'
      AND (t.fbclid IS NOT NULL
           OR lower(coalesce(t.utm_source, '')) IN
              ('facebook', 'fb', 'instagram', 'ig', 'meta'))
      -- A normal post from the Social page is not an ad.
      AND NOT ${socialPostTouchSql(sql)}))`;

export type SweepResult = {
  opened: number;
  reopened: number;
  secondFollowUps: number;
  lost: number;
};

export async function sweepAdLeads(
  now = new Date(),
  sinceRaw = process.env.AD_LEADS_SINCE,
): Promise<SweepResult> {
  const since = sinceRaw ? new Date(sinceRaw) : null;
  const out: SweepResult = {
    opened: 0,
    reopened: 0,
    secondFollowUps: 0,
    lost: 0,
  };
  if (!since || Number.isNaN(since.getTime())) return out;
  out.opened = await openDeals(since);
  out.reopened = await reopenReplied(since);
  const r = await runClock(since, now);
  out.secondFollowUps = r.secondFollowUps;
  out.lost = r.lost;
  return out;
}

// One deal per ad lead: the person's newest ad touch since `since`, when they
// have no open deal and no deal made after that touch.
// New ad-lead deals and their tasks go to the Sales team in CRM Settings
// (team code `sales`, the list the enquiry system also uses), round robin: the
// active member given one longest ago. No Sales team, or no active member: no
// owner, and the job carries on.
async function nextSalesOwner(): Promise<string | null> {
  const [team] = await db()`SELECT id FROM team WHERE code = 'sales'`;
  if (!team) return null;
  const owner = await nextInTeam(team.id as string);
  await noteAssigned(team.id as string, owner);
  return owner;
}

async function openDeals(since: Date): Promise<number> {
  const sql = db();
  const rows = await sql`
     SELECT DISTINCT ON (t.person_id) t.id, t.person_id, t.form_name,
            k.class_id IS NOT NULL AS linked, k.price_myr::text AS price_myr
     FROM touchpoint t
     JOIN person p ON p.id = t.person_id
     LEFT JOIN LATERAL (
       SELECT c.id AS class_id, c.price_myr
       FROM class_meta_campaign l JOIN class c ON c.id = l.class_id
       WHERE l.meta_campaign_id = coalesce(
         t.utm_campaign_id,
         (SELECT i.campaign_id FROM meta_ad_insight i WHERE i.ad_id = t.utm_ad_id LIMIT 1),
         (SELECT i.campaign_id FROM meta_ad_insight i WHERE i.ad_id = t.utm_content LIMIT 1))
     ) k ON true
     WHERE t.occurred_at >= ${since} AND ${adTouch(sql)}
       AND p.deleted_at IS NULL AND p.merged_into_id IS NULL
       AND (t.channel <> 'ctwa' OR EXISTS (
         SELECT 1 FROM enquiry e
         JOIN conversation c ON c.id = e.conversation_id
         WHERE e.person_id = t.person_id AND c.channel = 'whatsapp'))
       AND NOT (k.class_id IS NOT NULL AND coalesce(k.price_myr = 0, false))
       AND NOT EXISTS (
         SELECT 1 FROM deal d
         WHERE d.person_id = t.person_id AND d.deleted_at IS NULL
           AND (d.stage NOT IN ('won', 'lost') OR d.created_at >= t.occurred_at))
     ORDER BY t.person_id, t.occurred_at DESC
     LIMIT 200`;
  let opened = 0;
  for (const r of rows) {
    if (isFreeEventForm(r.form_name as string | null)) continue;
    const made = await withTransaction(async () => {
      const s = db();
      // Two runs at once must not both open one: lock the person first and
      // look again.
      await s`SELECT pg_advisory_xact_lock(hashtext(${`adlead:${r.person_id}`}))`;
      const [open] = await s`
        SELECT 1 FROM deal
        WHERE person_id = ${r.person_id} AND deleted_at IS NULL
          AND (stage NOT IN ('won', 'lost')
               OR source_touchpoint_id = ${r.id})`;
      if (open) return false;
      // Inside this transaction, so two leads at once go to two people.
      const owner = await nextSalesOwner();
      const [d] = await s`
        INSERT INTO deal (pipeline, stage, person_id, source_touchpoint_id,
                          owner_user_id)
        VALUES ('individual', 'new', ${r.person_id}, ${r.id}, ${owner})
        RETURNING id`;
      await writeAudit({
        userId: null,
        action: "create",
        entity: "deal",
        entityId: d.id,
        before: null,
        after: { source: "ad_lead", pipeline: "individual", stage: "new" },
      });
      await addTask(
        d.id,
        r.person_id as string,
        FOLLOW_UP_1,
        new Date(),
        campaignVerdict({
          linked: r.linked as boolean,
          priceMyr: r.price_myr as string | null,
        }) === "unknown"
          ? REVIEW_NOTE
          : null,
        owner,
      );
      return true;
    });
    if (made) opened++;
  }
  return opened;
}

// Lost by this job (reason No response, stage change with no user) and the
// person has sent a message since: back to New, clock restarted.
async function reopenReplied(since: Date): Promise<number> {
  const sql = db();
  const rows = await sql`
    SELECT d.id, d.person_id, d.owner_user_id FROM deal d
    JOIN lost_reason r ON r.id = d.lost_reason_id AND r.code = 'no_response'
    WHERE d.deleted_at IS NULL AND d.pipeline = 'individual'
      AND d.stage = 'lost' AND d.created_at >= ${since}
      AND (SELECT h.changed_by FROM deal_stage_history h
           WHERE h.deal_id = d.id AND h.to_stage = 'lost'
           ORDER BY h.changed_at DESC LIMIT 1) IS NULL
      AND (EXISTS (SELECT 1 FROM conversation_message m
                   WHERE m.person_id = d.person_id AND m.direction = 'in'
                     AND m.sent_at > d.lost_at
                     AND EXISTS (SELECT 1 FROM conversation c
                              WHERE c.id = m.conversation_id
                                AND c.business_phone = ${MAIN_NUMBER}))
           OR EXISTS (SELECT 1 FROM message_log l
                      WHERE l.person_id = d.person_id AND l.direction = 'in'
                        AND l.sent_at > d.lost_at))
    LIMIT 200`;
  let n = 0;
  for (const d of rows) {
    const ok = await withTransaction(async () => {
      const s = db();
      const [cur] = await s`
        SELECT stage FROM deal WHERE id = ${d.id} FOR UPDATE`;
      if (cur?.stage !== "lost") return false;
      await s`
        UPDATE deal SET stage = 'new', stage_changed_at = now(),
                        lost_at = NULL, lost_reason_id = NULL
        WHERE id = ${d.id}`;
      await s`
        INSERT INTO deal_stage_history (deal_id, from_stage, to_stage)
        VALUES (${d.id}, 'lost', 'new')`;
      await raiseEvent(
        "DealStageChanged",
        d.id,
        { dealId: d.id, fromStage: "lost", toStage: "new", byUserId: null },
        null,
      );
      await writeAudit({
        userId: null,
        action: "update",
        entity: "deal",
        entityId: d.id,
        before: { stage: "lost" },
        after: { stage: "new", reason: "lead wrote again" },
      });
      await addTask(
        d.id,
        d.person_id as string,
        FOLLOW_UP_1,
        new Date(),
        null,
        d.owner_user_id as string | null,
      );
      return true;
    });
    if (ok) n++;
  }
  return n;
}

async function addTask(
  dealId: string,
  personId: string,
  title: string,
  due: Date,
  notes: string | null = null,
  assignedTo: string | null = null,
) {
  const sql = db();
  const [t] = await sql`
    INSERT INTO task (type, title, person_id, deal_id, due_at, notes,
                      assigned_user_id)
    VALUES ('follow_up', ${title}, ${personId}, ${dealId}, ${due}, ${notes},
            ${assignedTo})
    RETURNING id`;
  await writeAudit({
    userId: null,
    action: "create",
    entity: "task",
    entityId: t.id,
    before: null,
    after: {
      type: "follow_up",
      deal_id: dealId,
      person_id: personId,
      assigned_user_id: assignedTo,
    },
  });
}

// Individual only: an HRDC deal waits in New while the company applies for its
// grant, and has its own submit-by reminder (22 Dec 2026).
async function runClock(
  since: Date,
  now: Date,
): Promise<{ secondFollowUps: number; lost: number }> {
  const sql = db();
  const deals = await sql`
     SELECT d.id, d.person_id, d.owner_user_id,
            d.stage_changed_at AS clock_start, d.stage
     FROM deal d
     JOIN touchpoint t ON t.id = d.source_touchpoint_id
     WHERE d.deleted_at IS NULL AND d.pipeline = 'individual'
       AND d.stage = 'new'
       AND d.created_at >= ${since}
       AND d.stage_changed_at <= ${new Date(now.getTime() - 24 * HOUR)}
       AND ${adTouch(sql)}
       -- Quoted: the company has an offer in hand, so silence is not
       -- "No response" (Shawn, 30 Dec 2026). A cancelled one is closed by hand.
       AND NOT EXISTS (SELECT 1 FROM company_quotation q WHERE q.deal_id = d.id)
     LIMIT 500`;
  let secondFollowUps = 0;
  let lost = 0;
  for (const d of deals) {
    const opened = new Date(d.clock_start as string);
    // A reply on either WhatsApp number: it only stops the deal being Lost.
    const [{ replied }] = await sql`
      SELECT (
        EXISTS (SELECT 1 FROM conversation_message m
                WHERE m.person_id = ${d.person_id} AND m.direction = 'in'
                  AND m.sent_at > ${opened})
        OR EXISTS (SELECT 1 FROM message_log l
                   WHERE l.person_id = ${d.person_id} AND l.direction = 'in'
                     AND l.sent_at > ${opened})) AS replied`;
    const step = clockStep(opened, now, replied as boolean);
    if (step === "wait") continue;
    await withTransaction(async () => {
      const s = db();
      const [cur] = await s`
        SELECT stage FROM deal WHERE id = ${d.id} FOR UPDATE`;
      if (cur?.stage !== "new") return; // staff moved it meanwhile
      const [have] = await s`
        SELECT 1 FROM task WHERE deal_id = ${d.id} AND title = ${FOLLOW_UP_2}
          AND created_at >= ${opened}`;
      if (!have) {
        await addTask(
          d.id,
          d.person_id,
          FOLLOW_UP_2,
          new Date(),
          null,
          d.owner_user_id as string | null,
        );
        secondFollowUps++;
      }
      if (step !== "lost") return;
      const [reason] = await s`
        SELECT id FROM lost_reason WHERE code = 'no_response'`;
      if (!reason) return; // seeded in migration 001; never skip silently
      await s`
        UPDATE deal SET stage = 'lost', stage_changed_at = now(),
                        lost_at = now(), lost_reason_id = ${reason.id}
        WHERE id = ${d.id}`;
      await s`
        INSERT INTO deal_stage_history (deal_id, from_stage, to_stage)
        VALUES (${d.id}, 'new', 'lost')`;
      await raiseEvent(
        "DealStageChanged",
        d.id,
        { dealId: d.id, fromStage: "new", toStage: "lost", byUserId: null },
        null,
      );
      await writeAudit({
        userId: null,
        action: "update",
        entity: "deal",
        entityId: d.id,
        before: { stage: "new" },
        after: { stage: "lost", lost_reason_id: reason.id },
      });
      lost++;
    });
  }
  return { secondFollowUps, lost };
}
