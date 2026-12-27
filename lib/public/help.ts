import { announceInboxChange } from "../realtime/inbox.ts";
import { z } from "zod";
import { writeAudit } from "../audit.ts";
import { createEnquiry } from "../enquiries/create.ts";
import { isValidEmail, normalizeEmail } from "../format/email.ts";
import { normalizePhoneE164 } from "../format/phone.ts";
import { findDuplicate } from "../people/dedupe.ts";
import { raiseDuplicateTask } from "../people/duplicate-review.ts";
import { dedupeCandidates } from "../people/service.ts";
import { db, withTransaction } from "../sql.ts";
import { putSupportFile } from "../uploads/signer.ts";
import { verifyProof } from "../uploads/verify.ts";
import { sendTicketReceipt } from "./support-email.ts";
import {
  ipLimited,
  rateLimitSecret,
  turnstile,
  captchaConfigured,
  type CaptchaVerifier,
  type Env,
} from "./guard.ts";

// The website help form (moved from lead_sales with migration 019): the
// customer picks a category, so the enquiry is made at once with that
// category's team and assignee (routing is deterministic, no guessing).
//
// One submission becomes, in one transaction:
//   - the person: matched by email or phone with §12.2 (a soft match still
//     creates, flagged for review), or created
//   - a web_form conversation and the customer's message in it
//   - an enquiry (channel web_form), with the next-working-day deadline
//
// Abuse protection (the §8.2 public-form protection, lib/public/guard.ts):
//   - rate limits: 10 a minute per IP (keyed hash, never the IP itself) and
//     3 an hour per email or phone
//   - a CAPTCHA check runs when one is configured (captchaConfigured);
//     none is chosen yet (decided 4 Nov: start without one). Unlike the lead
//     form, this one stays open without it.
//   - a repeated idempotency key returns the first enquiry, never a second
//
// It records no marketing consent: asking for help is not agreeing to
// marketing. Logs never hold the message, name, email, phone or IP.

export type { Env };

// The two student-support topics (migration 035). They need the PDPA consent
// tick and an email, and a certificate request needs the class and the name.
export const SUPPORT_CATEGORIES = ["certificate_request", "login_access"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// One optional file (a receipt or an HRDC letter): images or PDF, up to 5MB,
// its type read from the bytes, never from the name the browser declares.
export const MAX_SUPPORT_FILE_BYTES = 5 * 1024 * 1024;
export type SupportFile = { bytes: Uint8Array };

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null);

export const helpFormSchema = z
  .object({
    fullName: z
      .string({ error: "Your name is required" })
      .trim()
      .min(1, "Your name is required")
      .max(200),
    email: text(254).refine(
      (v) => v === null || isValidEmail(v),
      "Enter a valid email",
    ),
    phone: text(40),
    category: z
      .string({ error: "Choose a topic" })
      .trim()
      .regex(/^[a-z][a-z0-9_]{1,30}$/, "Choose a topic"),
    message: z
      .string({ error: "Tell us a little more" })
      .trim()
      .min(5, "Tell us a little more")
      .max(5000, "Up to 5000 characters"),
    preferredLanguage: z
      .enum(["en", "zh"])
      .nullish()
      .transform((v) => v ?? "en"),
    // A client may send one so a double submit can't make two enquiries.
    idempotencyKey: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9_.:-]{8,100}$/)
      .nullish()
      .transform((v) => v || null),
    captchaToken: z.string().max(4096).nullish(),
    // Student support (certificate request, login or access): the class the
    // student means, the name to print on the certificate, and the PDPA
    // consent line. Other topics ignore them.
    classId: z
      .string()
      .trim()
      .regex(UUID, "Pick your class")
      .nullish()
      .transform((v) => v || null),
    certificateName: text(200),
    consent: z
      .union([z.boolean(), z.enum(["true", "on", "1", "false", "0", ""])])
      .nullish()
      .transform((v) => v === true || v === "true" || v === "on" || v === "1"),
  })
  .superRefine((v, ctx) => {
    if (SUPPORT_CATEGORIES.includes(v.category)) {
      if (!v.consent)
        ctx.addIssue({
          code: "custom",
          path: ["consent"],
          message: "Please tick the box to continue",
        });
      if (!v.email)
        ctx.addIssue({
          code: "custom",
          path: ["email"],
          message: "Enter your email so we can send your ticket number",
        });
    }
    if (v.category === "certificate_request") {
      if (!v.classId)
        ctx.addIssue({
          code: "custom",
          path: ["classId"],
          message: "Pick your course and class date",
        });
      if (!v.certificateName)
        ctx.addIssue({
          code: "custom",
          path: ["certificateName"],
          message: "Enter your name as it should appear on the certificate",
        });
    }
    if (!v.email && !v.phone)
      ctx.addIssue({
        code: "custom",
        path: ["email"],
        message: "Enter an email or a phone number",
      });
  });
export type HelpFormInput = z.output<typeof helpFormSchema>;

export type HelpResult =
  | { kind: "created"; reference: string; replayed: boolean }
  | { kind: "rate_limited" }
  | { kind: "captcha_failed" }
  | { kind: "unknown_category" }
  | { kind: "bad_file"; message: string }
  | { kind: "unknown_class" };

// ---- Abuse protection ---------------------------------------------------------

// Cloudflare Turnstile (lib/public/guard.ts), used only once the secret and
// both site keys are set. Otherwise the form is open, protected by the rate
// limits alone.
export function helpCaptcha(
  env: Env,
  fetchImpl: typeof fetch = fetch,
): CaptchaVerifier | null {
  return captchaConfigured(env)
    ? turnstile(env.TURNSTILE_SECRET_KEY!.trim(), fetchImpl)
    : null;
}

export const CONTACT_LIMIT_PER_HOUR = 3;

// Help-form messages from this email or phone in the last hour.
async function contactLimited(
  emailNorm: string | null,
  phoneE164: string | null,
): Promise<boolean> {
  if (!emailNorm && !phoneE164) return false;
  const [r] = await db()`
    SELECT count(*)::int AS n
    FROM conversation_message m JOIN person p ON p.id = m.person_id
    WHERE m.channel = 'web_form' AND m.direction = 'in'
      AND m.sent_at > now() - interval '1 hour'
      AND (${emailNorm}::text IS NOT NULL AND p.email_norm = ${emailNorm}
           OR ${phoneE164}::text IS NOT NULL AND p.phone_e164 = ${phoneE164})`;
  return r.n >= CONTACT_LIMIT_PER_HOUR;
}

// Without a rate-limit secret the form stays closed rather than unlimited.
export function isHelpFormConfigured(env: Env): boolean {
  return rateLimitSecret(env) !== null;
}

// ---- Person -------------------------------------------------------------------

// §12.2: a hard match (same email or phone) is the person;
// a soft match still creates, flagged for review with a duplicate task.
async function findOrCreatePerson(input: HelpFormInput): Promise<string> {
  const emailNorm = input.email ? normalizeEmail(input.email) : null;
  const phoneE164 = input.phone ? normalizePhoneE164(input.phone) : null;
  const candidate = {
    fullName: input.fullName,
    emailNorm,
    phoneE164,
    companyNorm: null,
  };
  const dup = findDuplicate(candidate, await dedupeCandidates(candidate, null));
  if (dup.kind === "hard") return dup.match.id;
  const reason =
    input.phone && !phoneE164
      ? "phone_unnormalised"
      : dup.kind === "soft"
        ? `possible_duplicate_${dup.on}`
        : null;
  const [p] = await db()`
    INSERT INTO person (full_name, email, phone, phone_e164, whatsapp_e164,
                        preferred_language, needs_review, needs_review_reason)
    VALUES (${input.fullName}, ${input.email}, ${input.phone}, ${phoneE164},
            ${phoneE164}, ${input.preferredLanguage}, ${reason !== null},
            ${reason})
    RETURNING id`;
  if (dup.kind === "soft")
    await raiseDuplicateTask(
      p.id,
      { id: dup.match.id, fullName: dup.match.fullName },
      null,
    );
  await writeAudit({
    userId: null,
    action: "create",
    entity: "person",
    entityId: p.id,
    before: null,
    after: { source: "help_form" },
  });
  return p.id as string;
}

// ---- Submit -------------------------------------------------------------------

export async function submitHelpForm(
  ...args: Parameters<typeof submitHelpFormInner>
): Promise<HelpResult> {
  const r = await submitHelpFormInner(...args);
  // A new ticket is a new Inbox message: open Inbox pages load it.
  if (r.kind === "created" && !r.replayed) await announceInboxChange();
  return r;
}

async function submitHelpFormInner(
  input: HelpFormInput,
  ctx: {
    ip: string | null;
    env: Env;
    captcha?: CaptchaVerifier | null;
    file?: SupportFile | null;
    // Tests pass a fake; production sends through Resend.
    mail?: typeof sendTicketReceipt;
  },
): Promise<HelpResult> {
  const captcha =
    ctx.captcha === undefined ? helpCaptcha(ctx.env) : ctx.captcha;
  if (captcha && !(await captcha(input.captchaToken, ctx.ip)))
    return { kind: "captcha_failed" };

  // A repeat of an accepted submission answers with the same enquiry, before
  // any limit is spent on it.
  if (input.idempotencyKey) {
    const prev = await replay(input.idempotencyKey);
    if (prev) return { kind: "created", reference: prev, replayed: true };
  }

  if (await ipLimited(ctx.env, ctx.ip)) return { kind: "rate_limited" };
  const emailNorm = input.email ? normalizeEmail(input.email) : null;
  const phoneE164 = input.phone ? normalizePhoneE164(input.phone) : null;
  if (await contactLimited(emailNorm, phoneE164))
    return { kind: "rate_limited" };

  const [cat] = await db()`
    SELECT code, label_en FROM enquiry_category
    WHERE code = ${input.category} AND active`;
  if (!cat) return { kind: "unknown_category" };

  let stored: string | null = null;
  if (ctx.file) {
    const check = verifyProof(ctx.file.bytes);
    if (!check.ok || ctx.file.bytes.length > MAX_SUPPORT_FILE_BYTES)
      return {
        kind: "bad_file",
        message:
          check.ok || check.reason === "too_large"
            ? "That file is over 5MB. Try a photo instead of a scan."
            : check.reason === "empty"
              ? "That file is empty."
              : "Attach a photo (JPG, PNG, WebP) or a PDF.",
      };
  }
  if (input.classId) {
    const [c] = await db()`SELECT 1 FROM class WHERE id = ${input.classId}`;
    if (!c) return { kind: "unknown_class" };
  }
  try {
    if (ctx.file) stored = await putSupportFile(ctx.file.bytes);
    const result = await save(
      input,
      cat as unknown as { code: string; label_en: string },
      stored,
    );
    if (result.kind === "created" && !result.replayed && input.email)
      // Best effort: a failed email never loses the ticket.
      await (ctx.mail ?? sendTicketReceipt)({
        to: input.email,
        name: input.fullName,
        number: result.reference,
        language: input.preferredLanguage,
      }).catch((e) =>
        console.error(
          "ticket receipt email failed:",
          e instanceof Error ? e.message : String(e),
        ),
      );
    return result;
  } catch (e) {
    // The same key submitted twice at once: the loser's insert of the key
    // fails and rolls back whole; answer with the winner's enquiry.
    const code = (e as { code?: string }).code;
    if (code === "23505" && input.idempotencyKey) {
      const prev = await replay(input.idempotencyKey);
      if (prev) return { kind: "created", reference: prev, replayed: true };
    }
    throw e;
  }
}

async function save(
  input: HelpFormInput,
  cat: { code: string; label_en: string },
  filePath: string | null,
): Promise<HelpResult> {
  return withTransaction(async () => {
    const sql = db();
    const submissionId = crypto.randomUUID();
    const key = input.idempotencyKey ?? `help:${submissionId}`;
    // Claims the key: a concurrent double submit fails here and rolls back.
    await sql`
      INSERT INTO integration_event (source, external_event_id, payload, status, processed_at)
      VALUES ('help_form', ${key}, ${sql.json({ submissionId, category: cat.code } as never)},
              'processed', now())`;

    const personId = await findOrCreatePerson(input);
    const [conv] = await sql`
      INSERT INTO conversation (person_id, channel, external_thread_id,
                                      last_message_at, last_inbound_at)
      VALUES (${personId}, 'web_form', ${submissionId}, now(), now())
      RETURNING id`;
    // The class the student means, and their enrolment in it when the email
    // or phone they gave is the one on file (else staff check by hand).
    const [cls] = input.classId
      ? await sql`
          SELECT cl.code, cl.start_date::text AS start_date, co.name_en
          FROM class cl JOIN course co ON co.id = cl.course_id
          WHERE cl.id = ${input.classId}`
      : [];
    const [enrol] = input.classId
      ? await sql`
          SELECT id FROM enrolment
          WHERE person_id = ${personId} AND class_id = ${input.classId}
            AND status NOT IN ('cancelled','refunded','transferred')
          ORDER BY created_at DESC LIMIT 1`
      : [];
    const details = [
      input.certificateName
        ? `Name on certificate: ${input.certificateName}`
        : null,
      cls ? `Class: ${cls.name_en} · ${cls.code} · ${cls.start_date}` : null,
    ].filter(Boolean);
    const body = details.length
      ? `${details.join("\n")}\n\n${input.message}`
      : input.message;
    await sql`
      INSERT INTO conversation_message (conversation_id, person_id, channel, direction,
                                 external_message_id, body, status, attachment_paths)
      VALUES (${conv.id}, ${personId}, 'web_form', 'in', ${submissionId},
              ${body}, 'received', ${filePath ? [filePath] : []})`;
    const firstLine = input.message.split(/\r?\n/)[0].trim();
    const subject = SUPPORT_CATEGORIES.includes(cat.code)
      ? cls
        ? `${cat.label_en}: ${cls.code}`.slice(0, 200)
        : cat.label_en
      : firstLine.length > 3
        ? firstLine.length > 80
          ? `${firstLine.slice(0, 77)}…`
          : firstLine
        : `Help form: ${cat.label_en}`;
    const made = await createEnquiry(
      {
        personId,
        conversationId: conv.id,
        channel: "web_form",
        category: cat.code,
        subject,
      },
      null,
    );
    // The category was checked active above, in this request; a change in
    // Settings between the two reads is the only way here.
    if (made.kind !== "ok") throw new Error(`help form: ${made.kind}`);
    if (input.classId)
      await sql`
        UPDATE enquiry SET class_id = ${input.classId},
                           enrolment_id = ${enrol?.id ?? null}
        WHERE id = ${made.enquiry.id}`;
    await sql`
      UPDATE integration_event
      SET payload = payload || ${sql.json({ reference: made.enquiry.number } as never)}
      WHERE source = 'help_form' AND external_event_id = ${key}`;
    return {
      kind: "created",
      reference: made.enquiry.number,
      replayed: false,
    };
  });
}

async function replay(key: string): Promise<string | null> {
  const [r] = await db()`
    SELECT payload->>'reference' AS n FROM integration_event
    WHERE source = 'help_form' AND external_event_id = ${key}`;
  return (r?.n as string | undefined) ?? null;
}

// The categories a customer may pick (active ones), for the form.
export async function helpCategories(lang: "en" | "zh" = "en") {
  const rows = await db()`
    SELECT code, label_en, label_zh FROM enquiry_category
    WHERE active ORDER BY position, code`;
  return rows.map((r) => ({
    code: r.code as string,
    label: ((lang === "zh" && r.label_zh) || r.label_en) as string,
  }));
}

// Courses and their classes for the support form's pickers: classes that
// started in the last 24 months or are still to come, newest first. Only what
// the public schedule already shows (names, code, dates, language).
export async function supportClassOptions() {
  const rows = await db()`
    SELECT cl.id, cl.code, cl.language, cl.start_date::text AS start_date,
           co.id AS course_id, co.name_en, co.name_zh
    FROM class cl JOIN course co ON co.id = cl.course_id
    WHERE cl.status NOT IN ('draft','cancelled')
      AND cl.start_date > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
                          - interval '24 months'
    ORDER BY co.name_en, cl.start_date DESC`;
  const courses = new Map<
    string,
    {
      id: string;
      name: string;
      classes: {
        id: string;
        code: string;
        startDate: string;
        language: string;
      }[];
    }
  >();
  for (const r of rows) {
    const c = courses.get(r.course_id) ?? {
      id: r.course_id as string,
      name: r.name_en as string,
      classes: [],
    };
    c.classes.push({
      id: r.id as string,
      code: r.code as string,
      startDate: r.start_date as string,
      language: r.language as string,
    });
    courses.set(r.course_id, c);
  }
  return [...courses.values()];
}
