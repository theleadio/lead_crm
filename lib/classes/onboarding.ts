import { createHash, randomUUID } from "node:crypto";
import { writeAudit } from "../audit.ts";
import { canWriteClass, type Viewer } from "../auth/permissions.ts";
import { isUuid } from "../people/service.ts";
import { db, withTransaction } from "../sql.ts";
import {
  problems,
  render,
  starter,
  type ClassFacts,
  type Lang,
  type Wording,
} from "./onboarding-text.ts";

// Class onboarding emails. Staff press Send on the class page; nothing here
// runs by itself, so no import, sync or status change can email anyone.
// A service email about a seat the student holds: no marketing consent.
// Off until a super_admin switches it on; the test to yourself works while off.

const SETTING = "onboarding_email";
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
  // Seats left out because they aren't confirmed yet.
  unconfirmed: number;
};

export type Deps = {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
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

export async function loadOnboarding(
  classId: string,
  viewer: Viewer,
): Promise<Onboarding | null> {
  if (!canWriteClass(viewer) || !isUuid(classId)) return null;
  const sql = db();
  const [c] = await sql`
    SELECT c.course_id, c.language, c.mode, c.status,
           c.start_date::text AS start_date, c.end_date::text AS end_date,
           to_char(c.start_time, 'HH24:MI') AS start_time,
           to_char(c.end_time, 'HH24:MI') AS end_time,
           c.venue_name, c.venue_address, c.online_url,
           co.name_en, co.name_zh,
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
  };
  const [own] = await sql`
    SELECT subject, body FROM onboarding_template WHERE class_id = ${classId}`;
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
    SELECT e.id, e.person_id, p.email,
           coalesce(p.preferred_name, p.full_name) AS name,
           e.status IN ('confirmed', 'onboarded') AS eligible,
           e.status IN ('reserved', 'payment_pending') AS waiting
    FROM enrolment e JOIN person p ON p.id = e.person_id
    WHERE e.class_id = ${classId} AND p.deleted_at IS NULL
    ORDER BY lower(coalesce(p.full_name, '')), e.id`;

  const emails = await sql`
    SELECT enrolment_id, email_hash, status, error,
           coalesce(sent_at, created_at) AS at,
           -- Read through jsonb so the tab still loads before 049 is run.
           CASE WHEN to_jsonb(o) ->> 'clicked_at' IS NOT NULL THEN 'clicked'
                WHEN to_jsonb(o) ->> 'opened_at' IS NOT NULL THEN 'opened'
                WHEN to_jsonb(o) ->> 'delivered_at' IS NOT NULL THEN 'delivered'
           END AS seen
    FROM onboarding_email o WHERE class_id = ${classId}
    ORDER BY created_at`;
  const bySeat = new Map(emails.map((e) => [e.enrolment_id as string, e]));
  const taken = new Set(
    emails.filter((e) => e.status !== "failed").map((e) => e.email_hash),
  );

  const recipients: Recipient[] = [];
  for (const s of seats) {
    if (!s.eligible) continue;
    const email = ((s.email as string | null) ?? "").trim() || null;
    const row = bySeat.get(s.id as string);
    let state: Recipient["state"];
    if (row?.status === "sent") state = "sent";
    else if (row?.status === "sending") state = "unsure";
    else if (!email) state = "no_email";
    else if (row?.status === "bounced" && row.email_hash === hash(email))
      state = "bounced";
    else if (taken.has(hash(email))) state = "same_email";
    else {
      state = row?.status === "failed" ? "failed" : "ready";
      // The next seat with this address is covered by this one.
      taken.add(hash(email));
    }
    recipients.push({
      enrolmentId: s.id as string,
      personId: s.person_id as string,
      name: (s.name as string | null) ?? "",
      email,
      state,
      at: row ? new Date(row.at as string).toISOString() : null,
      error: (row?.error as string | null) ?? null,
      seen: state === "sent" ? (row!.seen as Recipient["seen"]) : null,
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
    unconfirmed: seats.filter((s) => s.waiting).length,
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

export async function saveWording(
  classId: string,
  w: Wording,
  viewer: Viewer,
): Promise<Result> {
  if (!canWriteClass(viewer))
    return no(403, "Only operations can change this email.");
  const [c] = isUuid(classId)
    ? await db()`SELECT id FROM class WHERE id = ${classId}`
    : [];
  if (!c) return no(404, "This class doesn't exist.");
  await db()`
    INSERT INTO onboarding_template (class_id, subject, body, updated_by)
    VALUES (${classId}, ${w.subject}, ${w.body}, ${viewer.id})
    ON CONFLICT (class_id) DO UPDATE
    SET subject = excluded.subject, body = excluded.body,
        updated_by = excluded.updated_by, updated_at = now()`;
  return { ok: true };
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
            signal: AbortSignal.timeout(20_000),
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
// sent meanwhile.
export async function sendOnboarding(
  classId: string,
  w: Wording,
  enrolmentIds: string[],
  viewer: Viewer,
  deps: Deps = {},
): Promise<Result<{ sent: number; failed: number; unsure: number }>> {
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
      asked.has(r.enrolmentId) && (r.state === "ready" || r.state === "failed"),
  );
  if (!targets.length)
    return no(409, "Nobody left to send to. Reload the page.");

  // Claim each seat before asking Resend: two presses can't both claim one.
  const claimed = await withTransaction(async () => {
    const sql = db();
    const [send] = await sql`
      INSERT INTO onboarding_send (class_id, subject, body, sent_by)
      VALUES (${classId}, ${w.subject}, ${w.body}, ${viewer.id}) RETURNING id`;
    const out: { id: string; r: Recipient }[] = [];
    for (const r of targets) {
      const [row] = await sql`
        INSERT INTO onboarding_email
          (send_id, class_id, enrolment_id, person_id, email_hash, status)
        VALUES (${send.id}, ${classId}, ${r.enrolmentId}, ${r.personId},
                ${hash(r.email!)}, 'sending')
        ON CONFLICT DO NOTHING RETURNING id`;
      if (row) out.push({ id: row.id as string, r });
    }
    await writeAudit({
      userId: viewer.id,
      action: "create",
      entity: "onboarding_send",
      entityId: send.id as string,
      before: null,
      after: { class_id: classId, recipients: out.length },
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
  return { ok: true, ...count };
}
