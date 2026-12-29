import { db, withTransaction } from "../sql.ts";
import { MAIN_NUMBER } from "../../whatsapp/numbers.ts";
import {
  conditionsHold,
  conditionsSchema,
  CRM_TRIGGERS,
  type Facts,
  type TriggerName,
} from "./model.ts";

// The trigger watcher (automations spec §3): reads what happened since the
// last run and starts one run per active automation per cause. It only
// READS the CRM's event_outbox: the CRM's own worker takes those rows, and
// a read leaves them as they are.
//
// Each source has a cursor and is re-read with an overlap (a row can
// commit after a later one), and a run is unique per (automation, cause),
// so re-reading never starts a run twice. The first read of a source starts
// from now: older events never fire automations made later.

export const OVERLAP_MINUTES = 10;

type Cause = {
  trigger: TriggerName;
  at: Date; // when it happened
  sourceKey: string;
  personId: string;
  context: Record<string, unknown>;
  event: Record<string, unknown>;
};

// ---- Sources --------------------------------------------------------------------

// Rows of one source between the cursor (less the overlap) and now. The
// bound is kept as text: a JS Date would drop the microseconds and could
// miss a row in the same millisecond (see lib/lms/watch.ts).
async function readWindow<T>(
  name: string,
  read: (from: string, to: string) => Promise<T[]>,
): Promise<T[]> {
  const sql = db();
  const [{ now }] = await sql`SELECT clock_timestamp()::text AS now`;
  const [c] = await sql`
    SELECT read_until::text AS read_until FROM sales.automation_cursor
    WHERE name = ${name} FOR UPDATE`;
  if (!c) {
    await sql`
      INSERT INTO sales.automation_cursor (name, read_until)
      VALUES (${name}, ${now}::text::timestamptz)`;
    return [];
  }
  const rows = await read(c.read_until as string, now as string);
  await sql`
    UPDATE sales.automation_cursor SET read_until = ${now}::text::timestamptz
    WHERE name = ${name}`;
  return rows;
}

// CRM events, each resolved to the person (or people) it is about.
async function outboxCauses(triggers: Set<string>): Promise<Cause[]> {
  const sql = db();
  const wanted = [...triggers].filter((t) => t in CRM_TRIGGERS);
  const rows = await readWindow("outbox", (from, to) =>
    wanted.length === 0
      ? Promise.resolve([])
      : sql`
          SELECT id, type, aggregate_id, payload, created_at FROM event_outbox
          WHERE type = ANY(${wanted})
            AND created_at > ${from}::text::timestamptz
                             - make_interval(mins => ${OVERLAP_MINUTES})
            AND created_at <= ${to}::text::timestamptz
          ORDER BY created_at, id`,
  );
  const out: Cause[] = [];
  for (const r of rows) {
    const trigger = r.type as keyof typeof CRM_TRIGGERS;
    const payload = (r.payload ?? {}) as Record<string, unknown>;
    const how = CRM_TRIGGERS[trigger];
    const agg = r.aggregate_id as string;
    const one = async (q: Promise<readonly Record<string, unknown>[]>) =>
      ((await q)[0] ?? null) as Record<string, string | null> | null;
    let people: { personId: string; extra: Record<string, unknown> }[] = [];
    if (how === "person") people = [{ personId: agg, extra: {} }];
    else if (how === "deal" || how === "deal_in_payload") {
      const dealId = how === "deal" ? agg : String(payload.dealId ?? "");
      const d = dealId
        ? await one(sql`SELECT person_id FROM deal WHERE id = ${dealId}`)
        : null;
      if (d?.person_id) people = [{ personId: d.person_id, extra: { dealId } }];
    } else if (how === "enrolment") {
      const e = await one(
        sql`SELECT person_id, class_id FROM enrolment WHERE id = ${agg}`,
      );
      if (e?.person_id)
        people = [
          {
            personId: e.person_id,
            extra: { enrolmentId: agg, classId: e.class_id },
          },
        ];
    } else if (how === "payment") {
      const e = await one(sql`
        SELECT e.id, e.person_id, e.class_id FROM payment p
        JOIN enrolment e ON e.id = p.enrolment_id WHERE p.id = ${agg}`);
      if (e?.person_id)
        people = [
          {
            personId: e.person_id,
            extra: { enrolmentId: e.id, classId: e.class_id, paymentId: agg },
          },
        ];
    } else if (how === "enrolments_in_payload") {
      const ids = Array.isArray(payload.enrolmentIds)
        ? (payload.enrolmentIds as unknown[]).map(String)
        : [];
      if (ids.length)
        people = (
          await sql`
            SELECT id, person_id FROM enrolment WHERE id = ANY(${ids}::uuid[])`
        ).map((e) => ({
          personId: e.person_id as string,
          extra: { enrolmentId: e.id, classId: agg },
        }));
    }
    for (const p of people)
      out.push({
        trigger,
        at: r.created_at as Date,
        sourceKey:
          people.length > 1
            ? `outbox:${r.id}:${p.extra.enrolmentId}`
            : `outbox:${r.id}`,
        personId: p.personId,
        context: { eventId: r.id, ...p.extra },
        event: payload,
      });
  }
  return out;
}

// New CRM enquiries (lead_crm `enquiry`, which holds the former tickets since
// its migration 019), read only. The cursor is `enquiry`: a fresh cursor
// starts at now, so switching to it never fires for old enquiries.
async function enquiryCauses(): Promise<Cause[]> {
  const sql = db();
  const rows = await readWindow(
    "enquiry",
    (from, to) => sql`
    SELECT e.id, e.person_id, e.category, e.channel, e.number, e.created_at, t.code AS team
    FROM enquiry e JOIN team t ON t.id = e.team_id
    WHERE e.created_at > ${from}::text::timestamptz - make_interval(mins => ${OVERLAP_MINUTES})
      AND e.created_at <= ${to}::text::timestamptz`,
  );
  return rows.map((e) => ({
    trigger: "EnquiryCreated",
    at: e.created_at,
    sourceKey: `enquiry:${e.id}`,
    personId: e.person_id,
    context: { enquiryId: e.id },
    event: {
      category: e.category,
      channel: e.channel,
      team: e.team,
      number: e.number,
    },
  }));
}

async function messageCauses(): Promise<Cause[]> {
  const sql = db();
  const rows = await readWindow(
    "message",
    (from, to) => sql`
    SELECT m.id, m.person_id, m.channel, m.conversation_id, m.created_at
    FROM conversation_message m
    JOIN conversation c ON c.id = m.conversation_id
    WHERE m.direction = 'in'
      -- A chat on our second WhatsApp number stays in the Inbox only.
      AND c.business_phone = ${MAIN_NUMBER}
      -- Copied-in history (lead_crm lib/wati/history.ts) never starts a flow.
      AND NOT m.imported
      AND m.created_at > ${from}::text::timestamptz - make_interval(mins => ${OVERLAP_MINUTES})
      AND m.created_at <= ${to}::text::timestamptz`,
  );
  return rows.map((m) => ({
    trigger: "MessageReceived",
    at: m.created_at,
    sourceKey: `message:${m.id}`,
    personId: m.person_id,
    context: { conversationId: m.conversation_id, messageId: m.id },
    event: { channel: m.channel },
  }));
}

async function lmsCauses(): Promise<Cause[]> {
  const sql = db();
  const rows = await readWindow(
    "lms_account",
    (from, to) => sql`
    SELECT n.id, n.sent_at, e.id AS enrolment_id, e.person_id, e.class_id
    FROM sales.lms_notice n
    JOIN enrolment o ON o.id = n.ref_id
    -- A move is sent as one transfer (no confirm for the new seat), so the
    -- new seat starts onboarding from it, as it did from its own confirm.
    JOIN enrolment e ON e.id = CASE WHEN n.kind = 'enrolment.transferred'
                                    THEN o.transferred_to_enrolment_id
                                    ELSE o.id END
    WHERE n.kind IN ('enrolment.confirmed', 'enrolment.transferred')
      AND n.sent_at IS NOT NULL
      -- Go-live backfill (scripts/lms-backfill.ts): those students were
      -- onboarded before, so they don't start onboarding again.
      AND n.source_key NOT LIKE 'backfill:%'
      AND n.sent_at > ${from}::text::timestamptz - make_interval(mins => ${OVERLAP_MINUTES})
      AND n.sent_at <= ${to}::text::timestamptz`,
  );
  return rows.map((n) => ({
    trigger: "LmsAccountReady",
    at: n.sent_at,
    sourceKey: `lms:${n.id}`,
    personId: n.person_id,
    context: { enrolmentId: n.enrolment_id, classId: n.class_id },
    event: {},
  }));
}

// Class reminders: a confirmed student whose class starts in 7, 3 or 1 days.
// Date-based, so there is no cursor: the same day is read on every pass and the
// run's source key (student, class, day count) keeps it to one run. An
// automation picks its day with a condition on event.daysBefore.
export const REMINDER_DAYS = [7, 3, 1] as const;

async function classReminderCauses(): Promise<Cause[]> {
  const sql = db();
  const rows = await sql`
    SELECT e.id AS enrolment_id, e.person_id, e.class_id,
           (c.start_date - (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)::int AS days_before
    FROM enrolment e
    JOIN class c ON c.id = e.class_id
    WHERE e.status IN ('confirmed', 'onboarded')
      AND c.status NOT IN ('cancelled', 'completed', 'draft')
      AND (c.start_date - (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
          = ANY(${[...REMINDER_DAYS]}::int[])`;
  const at = new Date();
  return rows.map((r) => ({
    trigger: "ClassReminder",
    at,
    sourceKey: `reminder:${r.enrolment_id}:${r.days_before}`,
    personId: r.person_id as string,
    context: { enrolmentId: r.enrolment_id, classId: r.class_id },
    event: { daysBefore: r.days_before },
  }));
}

// ---- Matching -------------------------------------------------------------------

async function factsFor(
  personId: string,
  event: Record<string, unknown>,
): Promise<Facts | null> {
  const sql = db();
  const [p] = await sql`
    SELECT preferred_language, email, coalesce(phone_e164, phone) AS phone
    FROM person WHERE id = ${personId} AND deleted_at IS NULL`;
  if (!p) return null;
  const tags = await sql`
    SELECT lower(t.name) AS name FROM person_tag pt JOIN tag t ON t.id = pt.tag_id
    WHERE pt.person_id = ${personId}`;
  return {
    preferredLanguage: p.preferred_language,
    tags: tags.map((t) => t.name as string),
    email: p.email,
    phone: p.phone,
    event,
  };
}

// One pass: read every source, start runs for active automations whose
// trigger fired and whose conditions hold. Returns how many runs started.
export async function watchTriggers(): Promise<number> {
  return withTransaction(async () => {
    const sql = db();
    const autos = await sql`
      SELECT id, trigger, conditions, active_since FROM sales.automation WHERE active`;
    const triggers = new Set(autos.map((a) => a.trigger as string));
    // Every source is read even with no automation for it, so its cursor
    // moves on: switching an automation on never fires it for old events.
    const causes = [
      ...(await outboxCauses(triggers)),
      ...(await enquiryCauses()),
      ...(await messageCauses()),
      ...(await lmsCauses()),
      ...(triggers.has("ClassReminder") ? await classReminderCauses() : []),
    ];
    let started = 0;
    for (const c of causes) {
      const matching = autos.filter(
        (a) =>
          a.trigger === c.trigger &&
          a.active_since !== null &&
          c.at >= (a.active_since as Date),
      );
      if (matching.length === 0) continue;
      const facts = await factsFor(c.personId, c.event);
      if (!facts) continue;
      for (const a of matching) {
        const conds = conditionsSchema.safeParse(a.conditions);
        if (!conds.success || !conditionsHold(conds.data, facts)) continue;
        const [run] = await sql`
          INSERT INTO sales.automation_run (automation_id, person_id, source_key, context)
          VALUES (${a.id}, ${c.personId}, ${c.sourceKey},
                  ${sql.json({ trigger: c.trigger, ...c.context, event: c.event } as never)})
          ON CONFLICT (automation_id, source_key) DO NOTHING
          RETURNING id`;
        if (!run) continue;
        await sql`
          INSERT INTO sales.automation_log (run_id, outcome, detail)
          VALUES (${run.id}, 'started', ${`${c.trigger} (${c.sourceKey})`})`;
        started++;
      }
    }
    return started;
  });
}
