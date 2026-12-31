import { createHash, randomUUID } from "node:crypto";
import { writeAudit } from "../audit.ts";
import { canWriteClass, type Viewer } from "../auth/permissions.ts";
import { isUuid } from "../people/service.ts";
import { afterCommit, db, withTransaction } from "../sql.ts";
import { confirmation, type Arrival } from "./onboarding-design.ts";
import {
  problems,
  render,
  starter,
  type ClassFacts,
  type Lang,
  type Wording,
} from "./onboarding-text.ts";

// Class emails. Staff can press Send (the onboarding email) on the class page.
// These run by themselves (Shawn, 29 and 31 Dec):
//   sendConfirmations  a short "your seat is confirmed" right after a seat is
//                      confirmed in the app. One switch for all classes.
//   sendAutomatic      for a class where it was switched on: the onboarding
//                      email 3 days before (at once for a later sign-up), and a
//                      gentle reminder the day before.
//   sendReminders      for the other classes, if switched on: one reminder the
//                      day before to those who haven't opened.
// An import or a SQL file raises no app event, so it emails nobody.
// A service email about a seat the student holds: no marketing consent.
// Off until a super_admin switches it on; the test to yourself works while off.

const SETTING = "onboarding_email";
const CONFIRMATION = "confirmation_email";
const BATCH = 100; // Resend's /emails/batch limit

export type Recipient = {
  enrolmentId: string;
  personId: string;
  name: string;
  email: string | null;
  // ready: will get it. sent / unsure: already asked for. no_email: can't.
  // same_email: this address already has it (e.g. the seat was booked again).
  // bounced: the address didn't take it; correct it to send again.
  state:
    | "ready"
    | "sent"
    | "unsure"
    | "failed"
    | "bounced"
    | "no_email"
    | "same_email";
  at: string | null;
  error: string | null;
  // How many emails this seat and address are numbered up to (0 = none). A
  // "send again" names the number it was shown, so it can't go twice.
  round: number;
  // When the automatic reminder (either kind) went.
  reminded: string | null;
  phone: string | null;
  // For staff to WhatsApp: email can't reach them, or both automatic emails
  // show no open and the class is tomorrow or sooner.
  whatsapp: boolean;
  // Had one email, delivered, not opened or clicked: the reminder is for them.
  remindable: boolean;
  // The furthest Resend has reported for a sent email, if it has.
  seen: "delivered" | "opened" | "clicked" | null;
};

export type Onboarding = {
  on: boolean;
  lang: Lang;
  facts: ClassFacts;
  wording: Wording;
  // Saved for this class. Only saved wording can be sent.
  saved: boolean;
  // The start date of the class this unsaved wording was copied from.
  copiedFrom: string | null;
  // Why nobody can be sent anything for this class (past, cancelled).
  closed: string | null;
  recipients: Recipient[];
  // The class's automatic reminder; null until 050 is run.
  reminder: { on: boolean; date: string } | null;
  // The automatic emails; null until 051 is run. `second` is the saved wording
  // of the email 3 days before, on `date`.
  auto: { since: string | null; date: string; second: Wording | null } | null;
  // Seats left out because they aren't confirmed yet.
  unconfirmed: number;
  // When the confirmation email (all classes) was switched on; null = off.
  confirmation: string | null;
  // It is past 10:00 three days before: the onboarding email is due already.
  late: boolean;
};

export type Deps = {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

export type Result<T = object> =
  ({ ok: true } & T) | { ok: false; status: number; message: string };

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

const no = (status: number, message: string) =>
  ({ ok: false, status, message }) as const;

const hash = (email: string) =>
  createHash("sha256").update(email.trim().toLowerCase()).digest("hex");

async function isOn(): Promise<boolean> {
  const [s] = await db()`SELECT value FROM app_setting WHERE key = ${SETTING}`;
  return (s?.value as { on?: unknown } | undefined)?.on === true;
}

// A class's WhatsApp group and Learning Portal links. Kept in app_setting, one
// row per class, so no database change is needed.
export type Links = { whatsapp: string; portal: string };

const linksKey = (classId: string) => `class_links:${classId}`;

async function linksOf(classId: string): Promise<Links> {
  const [s] = await db()`
    SELECT value FROM app_setting WHERE key = ${linksKey(classId)}`;
  const v = (s?.value ?? {}) as Partial<Links>;
  return { whatsapp: v.whatsapp ?? "", portal: v.portal ?? "" };
}

// Empty, or a plain https address that is safe inside an email link.
const isLink = (v: string) => v === "" || /^https:\/\/[^\s"'<>{}[\]]+$/.test(v);

export async function saveLinks(
  classId: string,
  links: Links,
  viewer: Viewer,
): Promise<Result> {
  if (!canWriteClass(viewer))
    return no(403, "Only operations can change this email.");
  const data = isUuid(classId) ? await load(classId) : null;
  if (!data) return no(404, "This class doesn't exist.");
  const next = {
    whatsapp: links.whatsapp.trim(),
    portal: links.portal.trim(),
  };
  if (!isLink(next.whatsapp) || !isLink(next.portal))
    return no(400, "Paste the full link, starting with https://");
  // While it sends by itself, a link its emails use can't be taken away.
  if (data.auto?.since) {
    const facts = { ...data.facts, ...next };
    const wrong = [data.wording, data.auto.second].flatMap((w) =>
      w ? problems(w, facts, data.lang) : [],
    )[0];
    if (wrong)
      return no(400, `Automatic sending is on for this class. ${wrong}`);
  }
  await withTransaction(async () => {
    const sql = db();
    await sql`
      INSERT INTO app_setting (key, value, created_by, updated_by)
      VALUES (${linksKey(classId)}, ${sql.json(next)}, ${viewer.id}, ${viewer.id})
      ON CONFLICT (key) DO UPDATE
      SET value = excluded.value, updated_by = excluded.updated_by,
          updated_at = now()`;
    await writeAudit({
      userId: viewer.id,
      action: "update",
      entity: "class",
      entityId: classId,
      before: { whatsapp: data.facts.whatsapp, portal: data.facts.portal },
      after: next,
    });
  });
  return { ok: true };
}

export async function loadOnboarding(
  classId: string,
  viewer: Viewer,
): Promise<Onboarding | null> {
  return canWriteClass(viewer) && isUuid(classId) ? load(classId) : null;
}

async function load(classId: string): Promise<Onboarding | null> {
  const sql = db();
  const [c] = await sql`
    SELECT c.course_id, c.language, c.mode, c.status,
           c.start_date::text AS start_date, c.end_date::text AS end_date,
           to_char(c.start_time, 'HH24:MI') AS start_time,
           to_char(c.end_time, 'HH24:MI') AS end_time,
           c.venue_name, c.venue_address, c.online_url,
           co.name_en, co.name_zh,
           (c.start_date - 1)::text AS day_before,
           (c.start_date - 3)::text AS three_before,
           now() >= ((c.start_date - 3) + time '10:00')
             AT TIME ZONE 'Asia/Kuala_Lumpur' AS late,
           (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
             >= c.start_date - 1 AS almost,
           c.start_date < (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS past
    FROM class c JOIN course co ON co.id = c.course_id
    WHERE c.id = ${classId}`;
  if (!c) return null;
  const lang: Lang = c.language === "zh" ? "zh" : "en";
  const facts: ClassFacts = {
    course: (lang === "zh" ? (c.name_zh ?? c.name_en) : c.name_en) as string,
    startDate: c.start_date,
    endDate: c.end_date,
    startTime: c.start_time,
    endTime: c.end_time,
    mode: c.mode,
    venueName: c.venue_name,
    venueAddress: c.venue_address,
    onlineUrl: c.online_url,
    ...(await linksOf(classId)),
  };
  const [own] = await sql`
    SELECT subject, body,
           -- Read through jsonb so the tab still loads before 050 is run.
           (to_jsonb(t) ->> 'remind')::boolean AS remind,
           to_jsonb(t) ->> 'reminder_subject' AS reminder_subject,
           to_jsonb(t) ->> 'reminder_body' AS reminder_body,
           (to_jsonb(t) ->> 'auto_on_at')::timestamptz AS auto_on_at
    FROM onboarding_template t WHERE class_id = ${classId}`;
  const [has050] = await sql`
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema()
      AND table_name = 'onboarding_template' AND column_name = 'remind'`;
  const [has051] = await sql`
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema()
      AND table_name = 'onboarding_template' AND column_name = 'auto_on_at'`;
  const since = own?.auto_on_at as Date | string | null | undefined;
  // Else start from the newest wording of the same course and language.
  const [copy] = own
    ? []
    : await sql`
        SELECT t.subject, t.body, k.start_date::text AS start_date
        FROM onboarding_template t JOIN class k ON k.id = t.class_id
        WHERE k.course_id = ${c.course_id} AND k.language = ${c.language}
        ORDER BY t.updated_at DESC LIMIT 1`;
  const t = own ?? copy;

  // Confirmed seats only. A pending or reserved seat gets nothing, HRDC ones
  // too, until staff confirm it (Shawn, 28 Dec).
  const seats = await sql`
    SELECT e.id, e.person_id, p.email, coalesce(p.phone_e164, p.phone) AS phone,
           coalesce(p.preferred_name, p.full_name) AS name,
           e.status IN ('confirmed', 'onboarded') AS eligible,
           e.status IN ('reserved', 'payment_pending') AS waiting
    FROM enrolment e JOIN person p ON p.id = e.person_id
    WHERE e.class_id = ${classId} AND p.deleted_at IS NULL
    ORDER BY lower(coalesce(p.full_name, '')), e.id`;

  const emails = await sql`
    SELECT enrolment_id, email_hash, status, error,
           coalesce(sent_at, created_at) AS at,
           coalesce((to_jsonb(o) ->> 'round')::int, 1) AS round,
           to_jsonb(o) ->> 'kind' AS kind,
           -- Read through jsonb so the tab still loads before 049 is run.
           CASE WHEN to_jsonb(o) ->> 'clicked_at' IS NOT NULL THEN 'clicked'
                WHEN to_jsonb(o) ->> 'opened_at' IS NOT NULL THEN 'opened'
                WHEN to_jsonb(o) ->> 'delivered_at' IS NOT NULL THEN 'delivered'
           END AS seen
    FROM onboarding_email o WHERE class_id = ${classId}
      -- The short confirmation is not the onboarding email.
      AND to_jsonb(o) ->> 'kind' IS DISTINCT FROM 'confirmation'
    ORDER BY round, created_at`;
  const iso = (v: unknown) => new Date(v as string).toISOString();

  const recipients: Recipient[] = [];
  const listed = new Set<string>();
  for (const s of seats) {
    if (!s.eligible) continue;
    const email = ((s.email as string | null) ?? "").trim() || null;
    const key = email ? hash(email) : null;
    // Everything sent for this seat, or to this address (a seat booked again).
    const mine = emails.filter(
      (e) => e.enrolment_id === s.id || e.email_hash === key,
    );
    const own = mine.filter((e) => e.enrolment_id === s.id);
    const toAddress = mine.filter((e) => e.email_hash === key);
    const last = toAddress.at(-1);
    const sent = own.filter((e) => e.status === "sent");
    let state: Recipient["state"];
    if (mine.some((e) => e.status === "sending")) state = "unsure";
    else if (!email) state = sent.length ? "sent" : "no_email";
    else if (last?.status === "bounced") state = "bounced";
    else if (sent.length) state = "sent";
    else if (toAddress.some((e) => e.status !== "failed") || listed.has(key!))
      state = "same_email";
    else state = own.at(-1)?.status === "failed" ? "failed" : "ready";
    // The next seat with this address is covered by this one.
    if (key) listed.add(key);

    const arrived = mine.filter((e) => e.status === "sent");
    const seen =
      (["clicked", "opened", "delivered"] as const).find((v) =>
        arrived.some((e) => e.seen === v),
      ) ?? null;
    const reminders = mine.filter(
      (e) => e.kind === "reminder" || e.kind === "class_reminder",
    );
    const reminder =
      reminders.find((e) => e.status === "sent") ?? reminders.at(-1);
    const unopened =
      reminder?.kind === "class_reminder" &&
      reminder.status === "sent" &&
      seen !== "opened" &&
      seen !== "clicked";
    const shown = sent.at(-1) ?? own.at(-1);
    recipients.push({
      enrolmentId: s.id as string,
      personId: s.person_id as string,
      name: (s.name as string | null) ?? "",
      email,
      state,
      at: shown ? iso(shown.at) : null,
      error: (mine.at(-1)?.error as string | null) ?? null,
      round: mine.reduce((n, e) => Math.max(n, e.round as number), 0),
      reminded: reminder?.status === "sent" ? iso(reminder.at) : null,
      phone: (s.phone as string | null) ?? null,
      whatsapp:
        Boolean(since) &&
        (state === "no_email" ||
          state === "bounced" ||
          state === "unsure" ||
          (unopened && Boolean(c.almost))),
      // One email only: a second one sent by hand is reminder enough.
      remindable:
        state === "sent" &&
        !reminder &&
        seen === "delivered" &&
        mine.filter((e) => e.status !== "failed").length === 1 &&
        arrived[0]?.email_hash === key,
      seen: state === "sent" ? seen : null,
    });
  }

  return {
    on: await isOn(),
    lang,
    facts,
    wording: t
      ? { subject: t.subject as string, body: t.body as string }
      : starter(lang, facts.mode),
    saved: Boolean(own),
    copiedFrom: (copy?.start_date as string | undefined) ?? null,
    closed:
      c.status === "cancelled"
        ? "This class is cancelled, so nothing can be sent."
        : c.status === "completed" || c.past
          ? "This class has started or ended, so nothing can be sent."
          : null,
    recipients,
    reminder: has050
      ? { on: own?.remind === true, date: c.day_before as string }
      : null,
    auto: has051
      ? {
          since: since ? iso(since) : null,
          date: c.three_before as string,
          second:
            own?.reminder_subject != null && own?.reminder_body != null
              ? {
                  subject: own.reminder_subject as string,
                  body: own.reminder_body as string,
                }
              : null,
        }
      : null,
    unconfirmed: seats.filter((s) => s.waiting).length,
    confirmation: await confirmationSince(),
    late: c.late === true,
  };
}

export async function setOnboardingOn(
  on: boolean,
  viewer: Viewer,
): Promise<Result> {
  if (viewer.role !== "super_admin")
    return no(
      403,
      "Only a super admin can switch onboarding emails on or off.",
    );
  await withTransaction(async () => {
    const sql = db();
    const before = await isOn();
    await sql`
      INSERT INTO app_setting (key, value, created_by, updated_by)
      VALUES (${SETTING}, ${sql.json({ on })}, ${viewer.id}, ${viewer.id})
      ON CONFLICT (key) DO UPDATE
      SET value = excluded.value, updated_by = excluded.updated_by,
          updated_at = now()`;
    await writeAudit({
      userId: viewer.id,
      action: "update",
      entity: "app_setting",
      entityId: null,
      before: { [SETTING]: before },
      after: { [SETTING]: on },
    });
  });
  return { ok: true };
}

// Two slots per class: "first" is part 1 (also what staff send by hand),
// "second" the email 3 days before.
export type Slot = "first" | "second";

export async function saveWording(
  classId: string,
  w: Wording,
  viewer: Viewer,
  slot: Slot = "first",
): Promise<Result> {
  if (!canWriteClass(viewer))
    return no(403, "Only operations can change this email.");
  const data = isUuid(classId) ? await load(classId) : null;
  if (!data) return no(404, "This class doesn't exist.");
  // While it sends by itself, a half-written email must not be saved.
  const wrong = data.auto?.since && problems(w, data.facts, data.lang)[0];
  if (wrong) return no(400, `Automatic sending is on for this class. ${wrong}`);
  if (slot === "second") {
    if (!data.auto) return no(409, "The database update (051) isn't run yet.");
    const [row] = await db()`
      UPDATE onboarding_template
      SET reminder_subject = ${w.subject}, reminder_body = ${w.body},
          updated_by = ${viewer.id}, updated_at = now()
      WHERE class_id = ${classId} RETURNING class_id`;
    return row ? { ok: true } : no(409, "Save the first email first.");
  }
  await db()`
    INSERT INTO onboarding_template (class_id, subject, body, updated_by)
    VALUES (${classId}, ${w.subject}, ${w.body}, ${viewer.id})
    ON CONFLICT (class_id) DO UPDATE
    SET subject = excluded.subject, body = excluded.body,
        updated_by = excluded.updated_by, updated_at = now()`;
  return { ok: true };
}

// Switching on lets the CRM email students with nobody pressing anything, so
// it takes a super admin. Switching off takes anyone who can edit the email.
export async function setAutomatic(
  classId: string,
  on: boolean,
  viewer: Viewer,
): Promise<Result> {
  if (on ? viewer.role !== "super_admin" : !canWriteClass(viewer))
    return no(403, "Only a super admin can switch automatic emails on.");
  const data = isUuid(classId) ? await load(classId) : null;
  if (!data) return no(404, "This class doesn't exist.");
  if (!data.auto) return no(409, "The database update (051) isn't run yet.");
  if (on) {
    if (data.closed) return no(409, data.closed);
    if (!data.saved || !data.auto.second)
      return no(409, "Save both emails for this class first.");
    const wrong = [data.wording, data.auto.second].flatMap((w) =>
      problems(w, data.facts, data.lang),
    )[0];
    if (wrong) return no(409, wrong);
  }
  return withTransaction(async () => {
    await db()`
      UPDATE onboarding_template
      SET auto_on_at = CASE WHEN ${on} THEN now() END, updated_by = ${viewer.id},
          updated_at = now()
      WHERE class_id = ${classId}`;
    await writeAudit({
      userId: viewer.id,
      action: "update",
      entity: "class",
      entityId: classId,
      before: { onboarding_automatic: Boolean(data.auto!.since) },
      after: { onboarding_automatic: on },
    });
    return { ok: true as const };
  });
}

function resend(deps: Deps) {
  const env = deps.env ?? process.env;
  return env.RESEND_API_KEY && env.EMAIL_FROM
    ? {
        from: env.EMAIL_FROM,
        post: async (path: string, idempotencyKey: string, body: unknown) =>
          (deps.fetchImpl ?? fetch)(`https://api.resend.com/${path}`, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${env.RESEND_API_KEY}`,
              "Content-Type": "application/json",
              "Idempotency-Key": idempotencyKey,
            },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(deps.timeoutMs ?? 20_000),
          }),
      }
    : null;
}

const NOT_CONNECTED = "Email isn't connected (Resend settings are missing).";

// The email as it would go, to the signed-in person only.
export async function sendTest(
  classId: string,
  w: Wording,
  viewer: Viewer,
  deps: Deps = {},
): Promise<Result<{ to: string }>> {
  const data = await loadOnboarding(classId, viewer);
  if (!data) return no(403, "Only operations can send this email.");
  const wrong = problems(w, data.facts, data.lang)[0];
  if (wrong) return no(400, wrong);
  const mail = resend(deps);
  if (!mail) return no(503, NOT_CONNECTED);
  const [u] = await db()`
    SELECT email, full_name FROM app_user WHERE id = ${viewer.id}`;
  const m = render(
    w,
    data.facts,
    data.lang,
    u.full_name as string,
    u.email as string,
  );
  const res = await mail
    .post("emails", `onboarding-test-${randomUUID()}`, {
      from: mail.from,
      to: [u.email],
      subject: `[Test] ${m.subject}`,
      html: m.html,
      text: m.text,
    })
    .catch(() => null);
  if (!res?.ok)
    return no(
      502,
      `The test didn't go (${res ? `Resend answered ${res.status}` : "no answer from Resend"}).`,
    );
  return { ok: true, to: u.email as string };
}

// Send to the seats the staff member was shown, less any that changed or were
// sent meanwhile. `again` holds, for each ticked seat that already has the
// email, the number the screen showed for it.
export async function sendOnboarding(
  classId: string,
  w: Wording,
  enrolmentIds: string[],
  viewer: Viewer,
  deps: Deps = {},
  again: Record<string, number> = {},
): Promise<Result<Count>> {
  const data = await loadOnboarding(classId, viewer);
  if (!data) return no(403, "Only operations can send this email.");
  if (!data.on) return no(409, "Onboarding emails are switched off.");
  if (data.closed) return no(409, data.closed);
  const wrong = problems(w, data.facts, data.lang)[0];
  if (wrong) return no(400, wrong);
  // Wording copied from an earlier class may still name its date or group.
  if (
    !data.saved ||
    w.subject !== data.wording.subject.trim() ||
    w.body !== data.wording.body
  )
    return no(409, "Save the wording for this class first.");
  const mail = resend(deps);
  if (!mail) return no(503, NOT_CONNECTED);
  const asked = new Set(enrolmentIds);
  const targets = data.recipients.filter(
    (r) =>
      asked.has(r.enrolmentId) &&
      (r.state === "ready" ||
        r.state === "failed" ||
        ((r.state === "sent" || r.state === "same_email") &&
          r.email !== null &&
          again[r.enrolmentId] === r.round)),
  );
  if (!targets.length)
    return no(409, "Nobody left to send to. Reload the page.");
  return {
    ok: true,
    ...(await deliver(classId, w, data, targets, "manual", viewer.id, mail)),
  };
}

type Count = { sent: number; failed: number; unsure: number };

async function deliver(
  classId: string,
  w: Wording,
  data: Onboarding,
  targets: Recipient[],
  kind: "manual" | "reminder" | "confirmation" | "class_reminder",
  by: string | null,
  mail: NonNullable<ReturnType<typeof resend>>,
): Promise<Count> {
  // Claim each seat before asking Resend: two presses can't both claim one.
  const claimed = await withTransaction(async () => {
    const sql = db();
    const [send] = await sql`
      INSERT INTO onboarding_send (class_id, subject, body, sent_by)
      VALUES (${classId}, ${w.subject}, ${w.body}, ${by}) RETURNING id`;
    const out: { id: string; r: Recipient }[] = [];
    for (const r of targets) {
      const [row] = await sql`
        INSERT INTO onboarding_email
          (send_id, class_id, enrolment_id, person_id, email_hash, status,
           round, kind)
        VALUES (${send.id}, ${classId}, ${r.enrolmentId}, ${r.personId},
                ${hash(r.email!)}, 'sending', ${r.round + 1}, ${kind})
        ON CONFLICT DO NOTHING RETURNING id`;
      if (row) out.push({ id: row.id as string, r });
    }
    await writeAudit({
      userId: by,
      action: "create",
      entity: "onboarding_send",
      entityId: send.id as string,
      before: null,
      after: {
        class_id: classId,
        recipients: out.length,
        ...(by ? {} : { by: "onboarding-reminders" }),
      },
    });
    return out;
  });
  const sql = db();
  const count = { sent: 0, failed: 0, unsure: 0 };
  type Claimed = (typeof claimed)[number];
  const message = ({ r }: Claimed) => {
    const m = render(w, data.facts, data.lang, r.name, r.email);
    return {
      from: mail.from,
      to: [r.email],
      subject: m.subject,
      html: m.html,
      text: m.text,
    };
  };
  // One request to Resend; a "too fast" answer is tried once more.
  const post = async (path: string, key: string, body: unknown) => {
    const ask = () => mail.post(path, key, body).catch(() => null);
    const res = await ask();
    if (res?.status !== 429) return res;
    await wait(1100);
    return ask();
  };
  const settle = async (batch: Claimed[], res: Response | null) => {
    const ids = batch.map((b) => b.id);
    // No answer: Resend may have them. Left as "sending", never sent again.
    // A server error may come after the emails were taken, too.
    if (!res || res.status >= 500) {
      count.unsure += ids.length;
      return;
    }
    if (!res.ok) {
      // Status only: Resend's error body can echo an address.
      const why =
        res.status === 429
          ? "Resend's sending limit was reached"
          : `Resend answered ${res.status}`;
      await sql`
        UPDATE onboarding_email SET status = 'failed', error = ${why}
        WHERE id = ANY(${ids}::uuid[])`;
      count.failed += ids.length;
      return;
    }
    const body = (await res.json().catch(() => null)) as {
      id?: string;
      data?: { id?: string }[];
    } | null;
    const sentAs = ids.map((_, n) => body?.data?.[n]?.id ?? body?.id ?? "");
    await sql`
      UPDATE onboarding_email e
      SET status = 'sent', sent_at = now(), resend_id = nullif(v.rid, '')
      FROM unnest(${ids}::uuid[], ${sentAs}::text[]) AS v(id, rid)
      WHERE e.id = v.id`;
    count.sent += ids.length;
  };
  for (let i = 0; i < claimed.length; i += BATCH) {
    const batch = claimed.slice(i, i + BATCH);
    const res = await post(
      "emails/batch",
      `onboarding-${batch[0].id}-${batch.length}`,
      batch.map(message),
    );
    // Resend refuses a whole batch for one bad address: send one by one, so
    // only that one fails. 10 requests a second is the account's limit.
    if (res?.status === 400 || res?.status === 422)
      for (const one of batch) {
        await settle(
          [one],
          await post("emails", `onboarding-${one.id}`, message(one)),
        );
        await wait(120);
      }
    else await settle(batch, res);
  }
  return count;
}

export async function setReminder(
  classId: string,
  on: boolean,
  viewer: Viewer,
): Promise<Result> {
  if (!canWriteClass(viewer))
    return no(403, "Only operations can change this email.");
  if (!isUuid(classId)) return no(404, "This class doesn't exist.");
  return withTransaction(async () => {
    const [row] = await db()`
      UPDATE onboarding_template
      SET remind = ${on}, updated_by = ${viewer.id}, updated_at = now()
      WHERE class_id = ${classId} RETURNING class_id`;
    if (!row) return no(409, "Save the wording for this class first.");
    await writeAudit({
      userId: viewer.id,
      action: "update",
      entity: "class",
      entityId: classId,
      before: null,
      after: { onboarding_reminder: on },
    });
    return { ok: true as const };
  });
}

// The automatic reminder, run by .github/workflows/sales-jobs.yml. A class is
// due from 10:00 (Malaysia) the day before it starts until midnight, so a late
// job still sends it in time and never on the class day. Only students whose
// email was delivered at least 24 hours ago and shows no open or click.
export async function sendReminders(
  deps: Deps & { now?: Date } = {},
): Promise<Count & { classes: number; held: number }> {
  const total = { classes: 0, held: 0, sent: 0, failed: 0, unsure: 0 };
  const mail = resend(deps);
  if (!mail || !(await isOn())) return total;
  const now = deps.now ?? new Date();
  const due = await db()`
    SELECT c.id FROM class c
    JOIN onboarding_template t ON t.class_id = c.id
    -- The automatic emails replace this one for a class that has them on.
    WHERE t.remind AND to_jsonb(t) ->> 'auto_on_at' IS NULL AND c.status NOT IN ('cancelled', 'completed')
      AND (${now}::timestamptz AT TIME ZONE 'Asia/Kuala_Lumpur')
          >= (c.start_date - 1) + time '10:00'
      AND (${now}::timestamptz AT TIME ZONE 'Asia/Kuala_Lumpur')
          < c.start_date::timestamp
    ORDER BY c.id`;
  for (const { id } of due) {
    const data = (await load(id as string))!;
    const targets = data.recipients.filter(
      (r) =>
        r.remindable &&
        now.getTime() - Date.parse(r.at!) >= 24 * 60 * 60 * 1000,
    );
    if (data.closed || !targets.length) continue;
    // Wording that can't go out (a detail since removed) waits for staff.
    if (problems(data.wording, data.facts, data.lang).length) {
      total.held += 1;
      continue;
    }
    const wording = {
      subject: `${data.lang === "zh" ? "提醒：" : "Reminder: "}${data.wording.subject}`,
      body: data.wording.body,
    };
    const r = await deliver(
      id as string,
      wording,
      data,
      targets,
      "reminder",
      null,
      mail,
    );
    total.classes += 1;
    total.sent += r.sent;
    total.failed += r.failed;
    total.unsure += r.unsure;
  }
  return total;
}

// Seats the app itself confirmed since `since`: paid, matched, confirmed or
// added by staff, HRD Corp approved, or transferred in. Imports and SQL files
// raise no such event, so they are never emailed automatically.
async function confirmedSince(classId: string, since: string) {
  const rows = await db()`
    SELECT DISTINCT e.id FROM enrolment e
    JOIN event_outbox o ON o.created_at >= ${since} AND (
         (o.type = 'EnrolmentConfirmed' AND o.aggregate_id = e.id)
      OR (o.type = 'EnrolmentCreated' AND o.aggregate_id = e.id
          AND o.payload ->> 'status' = 'confirmed'
          AND o.created_by IS NOT NULL)
      OR (o.type = 'EnrolmentTransferred'
          AND o.payload ->> 'newEnrolmentId' = e.id::text))
    WHERE e.class_id = ${classId}`;
  return new Set(rows.map((r) => r.id as string));
}

// When the confirmation email was switched on; null = off.
export async function confirmationSince(): Promise<string | null> {
  const [s] = await db()`
    SELECT value FROM app_setting WHERE key = ${CONFIRMATION}`;
  return (s?.value as { since?: string | null } | undefined)?.since ?? null;
}

// One switch for every class. Only seats confirmed from this moment on get it.
export async function setConfirmation(
  on: boolean,
  viewer: Viewer,
): Promise<Result> {
  if (viewer.role !== "super_admin")
    return no(403, "Only a super admin can switch the confirmation email.");
  await withTransaction(async () => {
    const sql = db();
    const before = await confirmationSince();
    if (on === Boolean(before)) return;
    // The database's clock, the one that stamps each confirmation.
    await sql`
      INSERT INTO app_setting (key, value, created_by, updated_by)
      VALUES (${CONFIRMATION},
              jsonb_build_object('since', CASE WHEN ${on} THEN now() END),
              ${viewer.id}, ${viewer.id})
      ON CONFLICT (key) DO UPDATE
      SET value = excluded.value, updated_by = excluded.updated_by,
          updated_at = now()`;
    await writeAudit({
      userId: viewer.id,
      action: "update",
      entity: "app_setting",
      entityId: null,
      before: { [CONFIRMATION]: Boolean(before) },
      after: { [CONFIRMATION]: on },
    });
  });
  return { ok: true };
}

// Run right after a seat is confirmed (one class) and by the scheduled job
// (all), which retries what Resend refused. One per seat and address, ever:
// it is numbered 0, apart from the onboarding emails.
export async function sendConfirmations(
  deps: Deps & { classId?: string } = {},
): Promise<Count & { classes: number }> {
  const total = { classes: 0, sent: 0, failed: 0, unsure: 0 };
  const mail = resend(deps);
  const since = mail && (await confirmationSince());
  if (!mail || !since) return total;
  const sql = db();
  const due = await sql`
    SELECT id FROM class
    WHERE status NOT IN ('cancelled', 'completed')
      AND start_date >= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
      ${deps.classId ? sql`AND id = ${deps.classId}` : sql``}
    ORDER BY start_date, id`;
  for (const c of due) {
    const id = c.id as string;
    const fresh = await confirmedSince(id, since);
    if (!fresh.size) continue;
    const data = (await load(id))!;
    const had = await db()`
      SELECT enrolment_id, email_hash FROM onboarding_email
      WHERE class_id = ${id} AND kind = 'confirmation' AND status <> 'failed'`;
    const done = new Set(had.flatMap((h) => [h.enrolment_id, h.email_hash]));
    const targets: Recipient[] = [];
    for (const r of data.recipients) {
      if (!fresh.has(r.enrolmentId) || !r.email) continue;
      if (done.has(r.enrolmentId) || done.has(hash(r.email))) continue;
      done.add(hash(r.email));
      // deliver() numbers it one above `round`, so this one is 0.
      targets.push({ ...r, round: -1 });
    }
    if (!targets.length) continue;
    // Only promise the onboarding email "now" when it really will go.
    const arrives: Arrival = !data.late
      ? "later"
      : data.on &&
          data.auto?.since &&
          data.auto.second &&
          !problems(data.wording, data.facts, data.lang).length
        ? "now"
        : "soon";
    const n = await deliver(
      id,
      confirmation(data.facts, arrives),
      data,
      targets,
      "confirmation",
      null,
      mail,
    );
    total.classes += 1;
    total.sent += n.sent;
    total.failed += n.failed;
    total.unsure += n.unsure;
  }
  return total;
}

// The automatic onboarding email and the reminder. Run right after a seat is
// confirmed (one class) and by .github/workflows/sales-jobs.yml (all).
export async function sendAutomatic(
  deps: Deps & { now?: Date; classId?: string; firstOnly?: boolean } = {},
): Promise<Count & { classes: number; held: number }> {
  const total = { classes: 0, held: 0, sent: 0, failed: 0, unsure: 0 };
  const mail = resend(deps);
  if (!mail || !(await isOn())) return total;
  const now = deps.now ?? new Date();
  const due = await db()`
    SELECT c.id,
           -- 10:00 Malaysia, three days before and the day before.
           ((c.start_date - 3) + time '10:00') AT TIME ZONE 'Asia/Kuala_Lumpur'
             AS onboard_from,
           ((c.start_date - 1) + time '10:00') AT TIME ZONE 'Asia/Kuala_Lumpur'
             AS remind_from,
           (c.start_date - 1)::timestamp AT TIME ZONE 'Asia/Kuala_Lumpur'
             AS cut_off,
           c.start_date::timestamp AT TIME ZONE 'Asia/Kuala_Lumpur' AS starts
    FROM class c
    JOIN onboarding_template t ON t.class_id = c.id
    WHERE to_jsonb(t) ->> 'auto_on_at' IS NOT NULL
      AND c.status NOT IN ('cancelled', 'completed')
      AND c.start_date >= (${now}::timestamptz AT TIME ZONE 'Asia/Kuala_Lumpur')::date
      ${deps.classId ? db()`AND c.id = ${deps.classId}` : db()``}
    ORDER BY c.start_date, c.id`;
  for (const c of due) {
    const id = c.id as string;
    let used = false;
    const run = async (
      kind: "manual" | "class_reminder",
      wording: Wording,
      data: Onboarding,
      targets: Recipient[],
    ) => {
      if (!targets.length) return;
      // Wording that can't go out (a detail since removed) waits for staff.
      if (problems(wording, data.facts, data.lang).length) {
        total.held += 1;
        return;
      }
      const r = await deliver(id, wording, data, targets, kind, null, mail);
      used = true;
      total.sent += r.sent;
      total.failed += r.failed;
      total.unsure += r.unsure;
    };

    const open = (at: string) =>
      now >= new Date(at) && now < new Date(c.starts as string);
    if (!open(c.onboard_from as string)) continue;
    let data = (await load(id))!;
    if (data.closed || !data.auto?.since || !data.auto.second) continue;
    // Everyone confirmed who hasn't had it, however they were added.
    await run(
      "manual",
      data.wording,
      data,
      data.recipients.filter(
        (r) => r.state === "ready" || r.state === "failed",
      ),
    );

    if (!deps.firstOnly && open(c.remind_from as string)) {
      data = (await load(id))!;
      // Only those who had the onboarding email before today: a later sign-up
      // has only just had it.
      const had = await db()`
        SELECT enrolment_id,
               bool_or(kind = 'class_reminder' AND status <> 'failed') AS done
        FROM onboarding_email
        WHERE class_id = ${id} AND kind <> 'confirmation'
        GROUP BY enrolment_id
        HAVING min(sent_at) FILTER (WHERE status = 'sent')
               < ${new Date(c.cut_off as string)}`;
      const due2 = new Set(
        had.filter((h) => !h.done).map((h) => h.enrolment_id as string),
      );
      await run(
        "class_reminder",
        data.auto!.second!,
        data,
        data.recipients.filter(
          (r) => r.state === "sent" && r.email && due2.has(r.enrolmentId),
        ),
      );
    }
    if (used) total.classes += 1;
  }
  return total;
}

// Called once a seat is confirmed, so the confirmation (and, within 3 days of
// class, the onboarding email) goes at once from the request that confirmed it.
// Inside a transaction it waits for the commit. It can never undo or block the
// change; the scheduled job retries what's missed or refused.
export async function emailConfirmedSeat(
  enrolmentId?: string,
  deps: Deps = {},
): Promise<void> {
  if (afterCommit(() => emailConfirmedSeat(enrolmentId, deps))) return;
  try {
    let classId: string | undefined;
    if (enrolmentId) {
      const [row] = await db()`
        SELECT class_id FROM enrolment WHERE id = ${enrolmentId}`;
      if (!row) return;
      classId = row.class_id as string;
    }
    const quick = { timeoutMs: 8_000, ...deps, classId };
    await sendConfirmations(quick);
    await sendAutomatic({ ...quick, firstOnly: true });
  } catch (e) {
    console.error(
      `class emails: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
}
