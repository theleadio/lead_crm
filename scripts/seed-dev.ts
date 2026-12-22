// Dev seed — fake data only (spec §2: never production data outside production).
//
//   npm run db:seed            fill an empty database
//   npm run db:seed -- --reset wipe business tables first, then fill
//
// Also links every Supabase login (auth.users) to an app_user, so signing
// in works. On a database with no Supabase auth schema (the DigitalOcean
// staging database, O48/O49) there is nothing to read: set
// SEED_LOGIN_AUTH_USER_ID (the user's id in the Supabase project) and
// SEED_LOGIN_EMAIL to link one login as super_admin instead.
// Refuses to run with NODE_ENV=production.
import postgres from "postgres";
import { SEED_USERS } from "./seed-ids.ts";

if (process.env.NODE_ENV === "production") {
  console.error("Refusing to seed a production database.");
  process.exit(1);
}
const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set (run with --env-file=.env.local).");
  process.exit(1);
}
const sql = postgres(url, {
  ssl: url.includes("sslmode=disable") ? false : "require",
  max: 1,
  onnotice: () => {},
});

const NAMES = [
  "Tan Mei Ling",
  "Ali bin Hassan",
  "Lim Wei Jie",
  "Nur Aisyah binti Ahmad",
  "Wong Kar Wai",
  "Siti Nurhaliza",
  "Chong Wei Ming",
  "Rajesh Kumar",
  "Lee Hui Min",
  "Muhammad Faiz",
  "Ng Pei Shan",
  "Kavitha Raman",
  "Ooi Chee Keong",
  "Farah Nabila",
  "Goh Siew Ling",
  "Arjun Pillai",
];
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();
const daysAgo = (d: number) => new Date(NOW - d * DAY);

// A seed makes under 100 people. Far more means real imported records (the
// dev database has held them since 30 Oct 2026), which --reset would delete.
const SEED_PEOPLE_CEILING = 1000;

async function reset() {
  const [{ n }] = await sql`SELECT count(*)::int AS n FROM person`;
  if (n > SEED_PEOPLE_CEILING) {
    console.error(
      `Refusing --reset: person has ${n} rows, more than a seed makes. ` +
        "This looks like real data. Point DATABASE_URL at a test database.",
    );
    process.exit(1);
  }
  // TRUNCATE skips the append-only row triggers. CASCADE on app_user also
  // empties lost_reason and app_setting (their created_by/updated_by FKs);
  // restoreReferenceData() puts the migration's rows back.
  await sql`
    TRUNCATE audit_log, message_log, consent, task, payment, enquiry,
             deal_stage_history, enrolment_status_history, enrolment, deal, class_notice, class, course,
             person_tag, tag, touchpoint, company_membership, company,
             event_outbox, integration_event, person, app_user CASCADE`;
}

// Reference rows migrations 001 and 006 insert. Copied here because TRUNCATE ...
// app_user CASCADE wipes them; ON CONFLICT keeps any edits. Runs on every
// seed, so an already-wiped database is repaired without --reset.
async function restoreReferenceData() {
  await sql`
    INSERT INTO lost_reason (code, label_en, sort_order) VALUES
      ('price',              'Price',                     10),
      ('timing',             'Timing / date',             20),
      ('language',           'Language',                  30),
      ('competitor',         'Chose a competitor',        40),
      ('no_hrdc_budget',     'No HRDC budget',            50),
      ('not_decision_maker', 'Not the decision-maker',    60),
      ('no_response',        'No response',               70),
      ('not_a_fit',          'Not a fit',                 80)
    ON CONFLICT (code) DO NOTHING`;
  await sql`
    INSERT INTO app_setting (key, value) VALUES
      ('reservation_expiry_hours',   '48'),
      -- Migration 006's row, wiped by the TRUNCATE above like the 001 ones.
      -- Without it the Stripe path's holds fall back to the 48-hour default
      -- and a Checkout session cannot match its seat (§12.1, §8.3).
      ('stripe_reservation_hours',   '24'),
      ('first_response_sla_minutes', '60'),
      ('idle_timeout_hours',         '8'),
      ('hrdc_grant_lead_days',       'null'),
      ('hrdc_claim_window_days',     'null')
    ON CONFLICT (key) DO NOTHING`;
}

async function seed() {
  await restoreReferenceData();
  const [{ n }] = await sql`SELECT count(*)::int AS n FROM person`;
  if (n > 0) {
    console.log(`person already has ${n} rows — use --reset to reseed.`);
    return;
  }

  await sql.begin(async (tx) => {
    // Staff. Seed Admin is for tests; real logins are linked below.
    await tx`
      INSERT INTO app_user (id, email, full_name, role_code, employment_type) VALUES
        (${SEED_USERS.admin},   'seed.admin@lead.test', 'Seed Admin', 'super_admin', 'full_time'),
        (${SEED_USERS.weiPing}, 'weiping@lead.test',    'Wei Ping',   'sales',       'full_time'),
        (${SEED_USERS.daphne},  'daphne@lead.test',     'Daphne',     'marketing',   'full_time'),
        (${SEED_USERS.leeYee},  'leeyee@lead.test',     'Lee Yee',    'part_time',   'part_time')`;
    // A staging database on DigitalOcean has no auth schema: sign-in lives in
    // a separate Supabase project, so the login comes from the environment.
    const [{ has_auth }] =
      await tx`SELECT to_regclass('auth.users') IS NOT NULL AS has_auth`;
    const logins: { id: string; email: string }[] = has_auth
      ? await tx`SELECT id, email FROM auth.users`
      : process.env.SEED_LOGIN_AUTH_USER_ID && process.env.SEED_LOGIN_EMAIL
        ? [
            {
              id: process.env.SEED_LOGIN_AUTH_USER_ID,
              email: process.env.SEED_LOGIN_EMAIL,
            },
          ]
        : [];
    if (!has_auth && logins.length === 0)
      console.log(
        "No auth schema and no SEED_LOGIN_AUTH_USER_ID / SEED_LOGIN_EMAIL: no login linked.",
      );
    for (const u of logins)
      await tx`
        INSERT INTO app_user (auth_user_id, email, full_name, role_code)
        VALUES (${u.id}, ${u.email}, ${u.email.split("@")[0]}, 'super_admin')
        ON CONFLICT (auth_user_id) DO NOTHING`;

    const tags = await tx`
      INSERT INTO tag (name, is_system) VALUES
        ('[source] meta', true), ('[workshop] 25 Sep', true),
        ('vip', false), ('hrdc', false), ('corporate', false), ('follow-up', false)
      RETURNING id, name`;
    const tagId = (name: string) => tags.find((t) => t.name === name)!.id;
    const TAG_SETS = [
      [],
      ["[source] meta"],
      ["[workshop] 25 Sep", "vip"],
      ["[source] meta", "hrdc", "corporate", "follow-up"],
    ];

    const companies = await tx`
      INSERT INTO company (legal_name, industry, hrdc_registered) VALUES
        ('Acme Sdn Bhd', 'Manufacturing', true), ('Maju Holdings', 'Retail', false)
      RETURNING id`;

    const [aia, aim] = await tx`
      INSERT INTO course (code, name_en, name_zh, track, duration_days, list_price_myr, hrdc_claimable) VALUES
        ('AIA', 'AI Agentic Automation', 'AI 智能体自动化', 'certification', 2, 3200, true),
        ('AIM', 'AI Mastery', 'AI 精通', 'mastery', 3, 4800, true)
      RETURNING id`;
    // AIM capacity is 30, not 25: the loop below enrols every student and
    // customer (30 of 60), and migration 006 refuses the 26th with no_seats.
    // 30 fills the class exactly, so the seed still shows a full class on 9.8.
    const [, aimClass] = await tx`
      INSERT INTO class (course_id, code, start_date, end_date, language, mode,
                         venue_name, venue_address, city, capacity, status, is_public) VALUES
        (${aia.id}, 'AIA-2610-EN', '2026-10-06', '2026-10-07', 'en', 'in_person',
         'AI365 Hub', 'Oval Damansara', 'Kuala Lumpur', 30, 'open', true),
        (${aim.id}, 'AIM-2610-EN', '2026-10-20', '2026-10-22', 'en', 'in_person',
         'AI365 Hub', 'Oval Damansara', 'Kuala Lumpur', 30, 'open', true)
      RETURNING id`;

    const owners = [SEED_USERS.weiPing, SEED_USERS.daphne, SEED_USERS.leeYee];
    for (let i = 0; i < 60; i++) {
      const name =
        NAMES[i % NAMES.length] +
        (i >= NAMES.length ? ` ${Math.floor(i / NAMES.length) + 1}` : "");
      const local = String(120_000_000 + i * 7919).slice(0, 9);
      const email = `${name.split(" ")[0].toLowerCase()}${i}@example.com`;
      const created = daysAgo(i);
      const activity = [0, 2, 5, 12, 40, null][i % 6];
      const stage = ["lead", "lead", "student", "customer"][i % 4];
      const owner = i % 4 === 1 ? null : owners[i % owners.length];

      const [p] = await tx`
        INSERT INTO person (full_name, email, phone, phone_e164, whatsapp_e164,
                            preferred_language, owner_user_id, needs_review,
                            needs_review_reason,
                            last_activity_at, created_at, updated_at)
        VALUES (${name}, ${email},
                ${`0${local.slice(0, 2)}-${local.slice(2, 5)} ${local.slice(5)}`},
                ${`+60${local}`}, ${`+60${local}`}, ${i % 3 === 2 ? "zh" : "en"},
                ${owner}, false, NULL,
                ${activity === null ? null : daysAgo(activity)}, ${created}, ${created})
        RETURNING id`;

      if (i % 4 < 2)
        await tx`INSERT INTO company_membership (person_id, company_id, job_title)
                 VALUES (${p.id}, ${companies[i % 2].id}, ${i % 2 ? "Manager" : "HR Executive"})`;
      for (const t of TAG_SETS[i % TAG_SETS.length])
        await tx`INSERT INTO person_tag (person_id, tag_id) VALUES (${p.id}, ${tagId(t)})`;

      await tx`
        INSERT INTO touchpoint (person_id, occurred_at, channel, utm_source, utm_campaign, is_first_touch)
        VALUES (${p.id}, ${created}, 'web_form', ${i % 2 ? "facebook" : "google"},
                'agentic_202610_leads_en', true)`;
      if (i % 3 === 0)
        await tx`INSERT INTO touchpoint (person_id, occurred_at, channel)
                 VALUES (${p.id}, ${new Date(created.getTime() + 30 * 3600e3)}, 'whatsapp')`;

      if (i % 3 === 0) {
        const [d] = await tx`
          INSERT INTO deal (pipeline, stage, person_id, course_id, amount_myr, owner_user_id)
          VALUES ('individual', 'engaged', ${p.id}, ${aia.id}, 3200, ${owner}) RETURNING id`;
        await tx`INSERT INTO deal_stage_history (deal_id, from_stage, to_stage, changed_at)
                 VALUES (${d.id}, 'new', 'engaged', ${new Date(created.getTime() + DAY)})`;
      }

      if (stage !== "lead") {
        const won = new Date(created.getTime() + DAY);
        const [d] = await tx`
          INSERT INTO deal (pipeline, stage, person_id, course_id, class_id, amount_myr,
                            owner_user_id, won_at)
          VALUES ('individual', 'won', ${p.id}, ${aim.id}, ${aimClass.id}, 4800, ${owner}, ${won})
          RETURNING id`;
        await tx`INSERT INTO deal_stage_history (deal_id, from_stage, to_stage, changed_at)
                 VALUES (${d.id}, 'checkout_sent', 'won', ${won})`;
        const completed = stage === "customer";
        const [e] = await tx`
          INSERT INTO enrolment (person_id, class_id, deal_id, status, price_paid_myr, completed_at)
          VALUES (${p.id}, ${aimClass.id}, ${d.id}, ${completed ? "completed" : "confirmed"},
                  ${completed ? 4800 : null}, ${completed ? won : null})
          RETURNING id`;
        if (completed)
          await tx`
            INSERT INTO payment (enrolment_id, deal_id, method, status, amount_myr, paid_at)
            VALUES (${e.id}, ${d.id}, 'stripe_card', 'succeeded', 4800,
                    ${new Date(created.getTime() + 2 * DAY)})`;
      }

      // Enquiries; Lee Yee (part-time) is assigned every fifth one (§6 v1.2).
      // First messages spread across the 60-minute SLA (§9.13): well inside,
      // at it, just over, days old. A few have a reply, inside or outside the
      // limit, so both branches of the SLA show without the WATI intake.
      if (i % 2 === 0 || i % 5 === 1) {
        const waited = [
          5,
          30,
          59,
          61,
          75,
          180,
          26 * 60,
          3 * 24 * 60,
          9 * 24 * 60,
        ][i % 9];
        const replyAfter = i % 3 === 0 ? (i % 2 ? 180 : 10) : null;
        const firstMessage = new Date(Date.now() - waited * 60e3);
        await tx`
          INSERT INTO enquiry (person_id, channel, category, status, handled_by,
                               assigned_user_id, first_message_at, first_response_at)
          VALUES (${p.id}, 'whatsapp', 'hrdc', ${i % 4 === 0 ? "human_resolved" : "open"},
                  ${i % 4 === 0 ? "user" : "ai"}, ${i % 5 === 1 ? SEED_USERS.leeYee : null},
                  ${firstMessage},
                  ${replyAfter !== null && replyAfter < waited ? new Date(firstMessage.getTime() + replyAfter * 60e3) : null})`;
      }

      await tx`
        INSERT INTO consent (person_id, purpose, is_granted, source, recorded_at) VALUES
          (${p.id}, 'marketing_email', true, 'web_form', ${created}),
          (${p.id}, 'marketing_whatsapp', ${i % 5 !== 0}, 'web_form', ${created})`;

      await tx`
        INSERT INTO task (type, title, person_id, assigned_user_id, done_at, done_by, created_at)
        VALUES ('call', 'First-contact call', ${p.id}, ${owner ?? SEED_USERS.weiPing},
                ${new Date(created.getTime() + 2 * 3600e3)}, ${owner ?? SEED_USERS.weiPing}, ${created})`;
      await tx`
        INSERT INTO message_log (person_id, channel, direction, status, sent_at)
        VALUES (${p.id}, 'whatsapp', 'in', 'received', ${new Date(created.getTime() + 3 * 3600e3)})`;
    }

    // Deals board (§9.5): every stage of both pipelines, some aged past the
    // amber (7 days) and red (14 days) marks, and corporate deals that hit
    // each §12.5/§12.6 guard.
    const [price] = await tx`SELECT id FROM lost_reason WHERE code = 'price'`;
    const members = await tx`
      SELECT person_id, company_id FROM company_membership ORDER BY created_at LIMIT 8`;
    const deal = async (
      d: Record<string, unknown> & { stage: string; days: number },
    ) => {
      const { days, from, ...cols } = d;
      const changed = daysAgo(days);
      const row = {
        ...cols,
        stage_changed_at: changed,
        won_at: d.stage === "won" ? changed : null,
        lost_at: d.stage === "lost" ? changed : null,
        lost_reason_id: d.stage === "lost" ? price.id : null,
      };
      const [r] = await tx`INSERT INTO deal ${tx(row)} RETURNING id`;
      await tx`INSERT INTO deal_stage_history (deal_id, from_stage, to_stage, changed_at, changed_by, created_by)
               VALUES (${r.id}, ${(from as string) ?? null}, ${d.stage}, ${changed},
                       ${(cols.owner_user_id as string) ?? SEED_USERS.admin},
                       ${SEED_USERS.admin})`;
      return r.id as string;
    };
    const m = (i: number) => members[i % members.length];
    const corp = (i: number) => ({
      pipeline: "corporate",
      person_id: m(i).person_id,
      company_id: m(i).company_id,
      course_id: aia.id,
      owner_user_id: i % 2 ? SEED_USERS.weiPing : null,
    });
    await deal({ ...corp(0), stage: "new", days: 1, company_id: null });
    // Missing company, headcount and funding type: the board's Incomplete
    // chip names more than one field (9.5).
    await deal({
      ...corp(7),
      stage: "new",
      days: 4,
      company_id: null,
      amount_myr: 9000,
    });
    // No headcount: blocked from submitted (§12.5).
    await deal({
      ...corp(1),
      stage: "new",
      days: 9,
      funding_type: "company",
      amount_myr: 16000,
    });
    await deal({
      ...corp(2),
      stage: "new",
      days: 3,
      headcount: 8,
      funding_type: "company",
      amount_myr: 25600,
    });
    await deal({
      ...corp(3),
      stage: "submitted",
      from: "new",
      days: 16,
      headcount: 12,
      funding_type: "hrdc",
      amount_myr: 38400,
      hrdc_grant_ref: "HRD-2026-0398",
      hrdc_deadline_date: "2026-11-30",
    });
    // HRDC without a grant ref: blocked from submitted (§12.6). In New with a
    // submit-by date, so it carries the open hrdc_deadline task 9.6 re-dates.
    // Owned, because §12.6 assigns the reminder to the deal owner — an
    // unassigned deal would seed a task belonging to nobody.
    const hrdcWaiting = await deal({
      ...corp(4),
      owner_user_id: SEED_USERS.weiPing,
      stage: "new",
      days: 5,
      headcount: 10,
      funding_type: "hrdc",
      amount_myr: 32000,
      hrdc_deadline_date: "2026-12-15",
    });
    // Assignee read off the deal, exactly as lib/deals/hrdc-task.ts does.
    await tx`
      INSERT INTO task (type, title, person_id, deal_id, assigned_user_id, due_at, created_by)
      SELECT 'hrdc_deadline', 'HRDC deadline', d.person_id, d.id, d.owner_user_id,
             (d.hrdc_deadline_date::date::timestamp AT TIME ZONE 'Asia/Kuala_Lumpur'),
             ${SEED_USERS.admin}
      FROM deal d WHERE d.id = ${hrdcWaiting}`;
    // Won with no enrolment, so 9.6 shows the prompt to create one.
    await deal({
      ...corp(5),
      stage: "won",
      from: "claim",
      days: 20,
      headcount: 6,
      funding_type: "hrdc",
      amount_myr: 19200,
      hrdc_grant_ref: "HRD-2026-0412",
      hrdc_approval_date: "2026-08-30",
      hrdc_deadline_date: "2026-08-20",
      hrdc_jd14_at: "2026-09-20T04:00:00Z",
      hrdc_jd14_by: SEED_USERS.weiPing,
      hrdc_claimed_at: "2026-09-25T04:00:00Z",
      hrdc_claimed_by: SEED_USERS.admin,
    });
    await deal({
      ...corp(6),
      stage: "lost",
      from: "new",
      days: 30,
      headcount: 4,
      funding_type: "self",
      amount_myr: 12800,
    });
    const ind = (i: number) => ({
      pipeline: "individual",
      person_id: m(i).person_id,
      course_id: aim.id,
      amount_myr: 4800,
      owner_user_id: SEED_USERS.weiPing,
    });
    await deal({ ...ind(0), stage: "qualified", from: "engaged", days: 9 });
    await deal({
      ...ind(1),
      stage: "checkout_sent",
      from: "qualified",
      days: 16,
    });
    await deal({
      ...ind(2),
      stage: "lost",
      from: "qualified",
      days: 4,
      amount_myr: null,
    });

    // §12.2 rule 3(b): the one real soft match in the seed — same normalised
    // name, same email local part, different domain, unrelated phones so the
    // hard match on phone_e164 never fires first. Written as createPerson
    // would write it: the flag plus the §7.1 pair task naming both records,
    // assigned to the duty super_admin and due today.
    const [original] = await tx`
      INSERT INTO person (full_name, email, phone, phone_e164, whatsapp_e164,
                          preferred_language, owner_user_id, created_at, updated_at)
      VALUES ('Lim Siew Hoon', 'siewhoon.lim@gmail.com', '012-700 1001',
              '+60127001001', '+60127001001', 'en', ${SEED_USERS.weiPing},
              ${daysAgo(30)}, ${daysAgo(30)})
      RETURNING id`;
    const [twin] = await tx`
      INSERT INTO person (full_name, email, phone, phone_e164, whatsapp_e164,
                          preferred_language, owner_user_id, needs_review,
                          needs_review_reason, created_at, updated_at)
      VALUES ('LIM SIEW-HOON', 'siewhoon.lim@acme.com', '012-700 2002',
              '+60127002002', '+60127002002', 'en', ${SEED_USERS.weiPing},
              true, 'possible_duplicate_email', ${daysAgo(2)}, ${daysAgo(2)})
      RETURNING id`;
    await tx`
      INSERT INTO task (type, title, person_id, related_person_id,
                        assigned_user_id, due_at, created_by)
      VALUES ('review_duplicate', 'Possible duplicate of Lim Siew Hoon',
              ${twin.id}, ${original.id}, ${SEED_USERS.admin},
              ${daysAgo(2)}, ${SEED_USERS.admin})`;

    // The other half of the §9.2 banner: a person flagged with no pair
    // recorded, as every record flagged before pairs were kept looks. The
    // screen must show the reason alone — §9.3 has nothing to open.
    await tx`
      INSERT INTO person (full_name, email, phone, phone_e164,
                          preferred_language, needs_review, needs_review_reason,
                          created_at, updated_at)
      VALUES ('Chandran Pillai', 'chandran.p@example.com', '012-700 3003',
              '+60127003003', 'en', true, 'possible_duplicate_company',
              ${daysAgo(40)}, ${daysAgo(40)})`;

    // Spec §4: a phone that couldn't be normalised is kept and flagged.
    await tx`
      INSERT INTO person (full_name, phone, needs_review, needs_review_reason, created_at, updated_at)
      VALUES ('Unknown Format', '12345', true, 'phone_unnormalised', ${daysAgo(61)}, ${daysAgo(61)})`;

    // 9.10 class detail: one class carrying every roster shape — a seat held,
    // a live reservation, an expired one, a cancelled row and a waitlisted
    // one — plus a notice waiting for approval (§12.1, §5 class_notice).
    const [detailClass] = await tx`
      INSERT INTO class (course_id, code, start_date, end_date, start_time,
                         end_time, language, mode, venue_name, venue_address,
                         city, capacity, status, is_public)
      VALUES (${aia.id}, 'AIA-2611-EN', '2026-11-10', '2026-11-11', '09:00',
              '17:00', 'en', 'in_person', 'AI365 Hub', 'Oval Damansara',
              'Kuala Lumpur', 12, 'open', true)
      RETURNING id`;
    const roster: [string, string, string | null][] = [
      ["confirmed", "Chong Wai Keat", null],
      ["payment_pending", "Nurul Aina", null],
      ["reserved", "Siti Zubaidah", "2 days"],
      ["reserved", "Expired Hold", "-3 hours"],
      ["cancelled", "Lim Jia Hui", null],
      ["waitlisted", "Raj Kumaran", null],
    ];
    for (const [i, [status, name, hold]] of roster.entries()) {
      // A phone is unique per §12.2 (person_phone_e164_uq), so each of these
      // gets its own.
      const local = `1990000${i}0`;
      const [p] = await tx`
        INSERT INTO person (full_name, phone, phone_e164, preferred_language)
        VALUES (${name}, ${`0${local.slice(0, 2)}-${local.slice(2, 5)} ${local.slice(5)}`},
                ${`+60${local}`}, 'en')
        RETURNING id`;
      await tx`
        INSERT INTO enrolment (person_id, class_id, status, seat_reserved_until,
                               price_paid_myr, payer_type, cancelled_reason)
        VALUES (${p.id}, ${detailClass.id}, ${status},
                now() + ${hold}::interval,
                ${status === "confirmed" ? 3200 : null},
                ${status === "payment_pending" ? "company" : "self"},
                ${status === "cancelled" ? "changed_mind" : null})`;
    }
    // A venue move the two confirmed-or-later students have not been told
    // about yet: 9.10 is where Operations approves it (§9.9, §11.1).
    await tx`
      INSERT INTO class_notice (class_id, status, changed_fields, message_en,
                                message_zh, recipient_count, created_by)
      VALUES (${detailClass.id}, 'pending',
              ${tx.json({ venueName: { from: "AI365 Hub", to: "Menara LEAD" } })},
              'Hello, there is a change to your class AIA-2611-EN.

Venue: AI365 Hub → Menara LEAD

Everything else stays the same.',
              '您好，您报名的课程 AIA-2611-EN 有以下更动。

上课地点: AI365 Hub → Menara LEAD

其他安排不变。',
              1, ${SEED_USERS.admin})`;
  });

  const [{ people }] = await sql`SELECT count(*)::int AS people FROM person`;
  const linked =
    await sql`SELECT email FROM app_user WHERE auth_user_id IS NOT NULL`;
  console.log(`Seeded ${people} people.`);
  console.log(
    `Logins linked as super_admin: ${linked.map((u) => u.email).join(", ") || "none (sign up first, then reseed)"}`,
  );
}

try {
  if (process.argv.includes("--reset")) await reset();
  await seed();
} finally {
  await sql.end();
}
