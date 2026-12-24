import type postgres from "postgres";
import { writeAudit } from "../audit.ts";
import { canWriteDealIn, type Viewer } from "../auth/permissions.ts";
import { brochureClassJoin, brochurePrefix } from "../classes/brochure.ts";
import { userGuidePrefix } from "../courses/user-guide.ts";
import { loadHolidays } from "../enquiries/routing.ts";
import { formatDate } from "../format/date.ts";
import { personThread } from "../inbox/service.ts";
import { isUuid } from "../people/service.ts";
import { db, withTransaction } from "../sql.ts";
import { checkPdf } from "../uploads/pdf.ts";
import type { readObject } from "../uploads/signer.ts";
import {
  deliverTemplate,
  type ReplyResult,
  type WatiOpts,
} from "../wati/send.ts";
import { HRDC_TITLES, hrdcEmail, type HrdcEmailFields } from "./hrdc-email.ts";
import { plainText } from "./message-marks.ts";
import { quotationPrefix } from "./hrdc-files.ts";
import { submitBy } from "./hrdc-submit-by.ts";
import { syncHrdcDeadlineTask } from "./hrdc-task.ts";
import { advanceHrdc } from "./stage-service.ts";

// The grant email and its WhatsApp reminder. Staff press Send each time:
// nothing here goes to a customer on its own.

const REPLY_TO = "hi@thelead.io";
const WHATSAPP_TEMPLATE = "hrdc_grant_reminder";

export type HrdcEmailDraft = {
  to: string | null;
  // Sent in place of the quotation PDF when there is none.
  quotationLink: string | null;
  // The course's user guide goes with it. A course without one still sends.
  userGuide: boolean;
  fields: HrdcEmailFields;
  // What stops it being sent, in words for the screen.
  missing: string[];
};

export type HrdcSendResult =
  | { kind: "sent" }
  | { kind: "not_found" }
  | { kind: "forbidden" }
  | { kind: "stale" }
  | { kind: "not_configured" }
  | { kind: "send_failed" }
  // Resend knows this key with other wording: an earlier try may have gone.
  | { kind: "maybe_sent" }
  | { kind: "invalid"; message: string };

async function loadDeal(id: string): Promise<postgres.Row | undefined> {
  if (!isUuid(id)) return undefined;
  const [deal] = await db()`
    SELECT d.id, d.stage, d.version::int AS version, d.person_id, d.course_id,
           d.funding_type, d.headcount, d.hrdc_document_key, d.hrdc_quote_link,
           d.hrdc_email_sent_at,
           d.hrdc_deadline_date::text AS deadline,
           p.full_name AS name,
           p.email, co.name_en AS programme, co.hrdc_programme_code,
           co.hrdc_user_guide_key, co.hrdc_user_guide_name,
           bc.id AS class_id, bc.hrdc_brochure_key,
           bc.start_date::text AS class_start, bc.end_date::text AS class_end,
           (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date::text AS today,
           (SELECT string_agg(pp.full_name, ', ' ORDER BY e.created_at)
            FROM enrolment e JOIN person pp ON pp.id = e.person_id
            WHERE e.deal_id = d.id
              AND e.status NOT IN ('cancelled', 'refunded', 'transferred')
           ) AS participants,
           (SELECT count(*)::int FROM enrolment e
            WHERE e.deal_id = d.id
              AND e.status NOT IN ('cancelled', 'refunded', 'transferred')
           ) AS seats
    FROM deal d
    JOIN person p ON p.id = d.person_id
    LEFT JOIN course co ON co.id = d.course_id
    ${brochureClassJoin(db())}
    WHERE d.id = ${id} AND d.deleted_at IS NULL AND d.pipeline = 'corporate'`;
  if (deal)
    deal.programme = HRDC_TITLES[deal.hrdc_programme_code] ?? deal.programme;
  return deal;
}

const linkFor = (deal: postgres.Row): string | null =>
  deal.hrdc_document_key ? null : deal.hrdc_quote_link;

function missingFor(deal: postgres.Row): string[] {
  return [
    !deal.email && "an email address on the contact's page",
    deal.funding_type !== "hrdc" && "the funding type set to HRDC",
    !deal.course_id && "a course on this deal",
    !deal.hrdc_document_key && !deal.hrdc_quote_link && "the quotation PDF",
    !deal.class_id && "a class on this deal, for its brochure",
    deal.class_id && !deal.hrdc_brochure_key && "the brochure of this class",
  ].filter((m): m is string => Boolean(m));
}

export async function hrdcEmailDraft(
  dealId: string,
  viewer: Viewer,
): Promise<
  | ({ kind: "ok" } & HrdcEmailDraft)
  | { kind: "not_found" }
  | { kind: "forbidden" }
> {
  if (!canWriteDealIn(viewer, "corporate")) return { kind: "forbidden" };
  const deal = await loadDeal(dealId);
  if (!deal) return { kind: "not_found" };
  return {
    kind: "ok",
    to: deal.email,
    quotationLink: linkFor(deal),
    userGuide: Boolean(deal.hrdc_user_guide_key),
    fields: {
      name: deal.name ?? "",
      programme: deal.programme ?? "",
      programmeCode: deal.hrdc_programme_code ?? "",
      submitBy: submitBy(deal.today, await loadHolidays()),
      trainingDate: deal.class_start ?? "",
      trainingEnd:
        deal.class_end === deal.class_start ? "" : (deal.class_end ?? ""),
      subject: null,
      participants: deal.participants ?? "",
      claudeNote: true,
      ask:
        deal.seats > 0 && deal.seats >= (deal.headcount ?? 0)
          ? "grant_id"
          : "details",
      message: null,
    },
    missing: missingFor(deal),
  };
}

const isDate = (s: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  !Number.isNaN(Date.parse(s)) &&
  new Date(s).toISOString().startsWith(s);
// 900101-14-5678, with any dashes, dots, slashes or spaces, or none. Not a
// phone number written with its +.
const IC_NUMBER =
  /(?<![\d+])\d{6}[\s\p{Pd}\u2212./_,·・]*\d{2}[\s\p{Pd}\u2212./_,·・]*\d{4}(?!\d)/u;
// Full-width digits count too, and nothing invisible can split the number.
const hasIc = (s: string) =>
  IC_NUMBER.test(
    plainText(s)
      .normalize("NFKC")
      .replace(/\p{Cf}/gu, ""),
  );

function fieldProblem(
  f: HrdcEmailFields,
  today: string,
  quotationLink: string | null,
): string | null {
  if (!f.name.trim()) return "Fill in the name.";
  if (!f.programme.trim()) return "Fill in the programme.";
  if (!f.programmeCode.trim()) return "Fill in the HRD Corp course code.";
  if (!isDate(f.submitBy) || f.submitBy < today)
    return "Pick a submit-by date from today on.";
  if (f.trainingDate && !isDate(f.trainingDate))
    return "Pick a valid training date, or leave it blank.";
  if (
    f.trainingEnd &&
    (!isDate(f.trainingEnd) || f.trainingEnd < f.trainingDate)
  )
    return "The last training day can't be before the first.";
  if (f.subject !== null && !f.subject.trim()) return "Write the subject.";
  // Any digit here: a passport number has no fixed form. An edited message is
  // sent instead of this list, and is checked below.
  if (f.message === null && /\d/.test(f.participants))
    return "Write names only under Participants, with no numbers.";
  if (
    [f.name, f.programme, f.programmeCode, f.subject ?? ""].some((s) =>
      hasIc(s),
    )
  )
    return "Leave IC numbers out of the email.";
  if (f.message !== null) {
    // Checked as the customer reads it: a mark could sit inside a number.
    const message = plainText(f.message);
    if (!message.trim()) return "Write the message.";
    // The deal, the task and the WhatsApp reminder all use this date.
    const by = formatDate(f.submitBy);
    if (!message.includes(by))
      return `The message must say the submit-by date, ${by}. To use another date, press Undo my edits and change it above.`;
    if (quotationLink && !message.includes(quotationLink))
      return "Keep the quotation link in the message: there is no PDF to attach.";
    // Its own long number is not an IC.
    if (hasIc(message.replaceAll(quotationLink ?? "\0", "")))
      return "Leave IC numbers out of the email.";
  }
  return null;
}

export async function sendHrdcEmail(
  dealId: string,
  fields: HrdcEmailFields,
  ifMatch: number,
  viewer: Viewer,
  deps: {
    fetchImpl?: typeof fetch;
    read?: typeof readObject;
    env?: Record<string, string | undefined>;
  } = {},
): Promise<HrdcSendResult> {
  if (!canWriteDealIn(viewer, "corporate")) return { kind: "forbidden" };
  const deal = await loadDeal(dealId);
  if (!deal) return { kind: "not_found" };
  if (deal.version !== ifMatch) return { kind: "stale" };
  const invalid = (message: string): HrdcSendResult => ({
    kind: "invalid",
    message,
  });
  if (deal.stage === "won" || deal.stage === "lost")
    return invalid("This deal is closed.");
  const missing = missingFor(deal);
  if (missing.length) return invalid(`Still needed: ${missing.join(", ")}.`);
  const problem = fieldProblem(fields, deal.today, linkFor(deal));
  if (problem) return invalid(problem);

  const env = deps.env ?? process.env;
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM) return { kind: "not_configured" };

  const [quotation, brochure, guide] = await Promise.all([
    deal.hrdc_document_key
      ? checkPdf(deal.hrdc_document_key, quotationPrefix(dealId), deps.read)
      : null,
    checkPdf(deal.hrdc_brochure_key, brochurePrefix(deal.class_id), deps.read),
    deal.hrdc_user_guide_key
      ? checkPdf(
          deal.hrdc_user_guide_key,
          userGuidePrefix(deal.course_id),
          deps.read,
        )
      : null,
  ]);
  if (quotation && !quotation.ok)
    return invalid(`Quotation: ${quotation.message}`);
  if (!brochure.ok) return invalid(`Brochure: ${brochure.message}`);
  if (guide && !guide.ok) return invalid(`User guide: ${guide.message}`);

  const pdf = (filename: string, bytes: Uint8Array) => ({
    filename,
    content: Buffer.from(bytes).toString("base64"),
  });
  try {
    const res = await (deps.fetchImpl ?? fetch)(
      "https://api.resend.com/emails",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.RESEND_API_KEY}`,
          "Content-Type": "application/json",
          // Two presses, or a retry after no answer, can't send two copies.
          "Idempotency-Key": `hrdc-email-${dealId}-v${ifMatch}`,
        },
        body: JSON.stringify({
          from: env.EMAIL_FROM,
          to: [deal.email],
          reply_to: REPLY_TO,
          // Until the CRM can show a sent email, the team finds it in this inbox.
          bcc: [REPLY_TO],
          ...hrdcEmail(fields, linkFor(deal), guide !== null),
          attachments: [
            ...(quotation ? [pdf("Quotation.pdf", quotation.bytes)] : []),
            pdf("Brochure.pdf", brochure.bytes),
            ...(guide
              ? [
                  pdf(
                    deal.hrdc_user_guide_name ?? "HRDC User Guide.pdf",
                    guide.bytes,
                  ),
                ]
              : []),
          ],
        }),
        signal: AbortSignal.timeout(20_000),
      },
    );
    if (res.status === 409) return { kind: "maybe_sent" };
    if (!res.ok) {
      // Status only: Resend's error body can echo the address.
      console.error(`hrdc email: Resend answered ${res.status}`);
      return { kind: "send_failed" };
    }
  } catch (e) {
    console.error(
      `hrdc email: no answer (${e instanceof Error ? e.name : "error"})`,
    );
    return { kind: "send_failed" };
  }

  // It has gone out, so this is saved even if the deal changed meanwhile.
  await withTransaction(async () => {
    const sql = db();
    const [now] = await sql`
      SELECT pipeline, stage, funding_type, owner_user_id, person_id, hrdc_grant_ref,
             hrdc_deadline_date::text AS deadline
      FROM deal WHERE id = ${dealId} FOR UPDATE`;
    await sql`
      UPDATE deal SET hrdc_deadline_date = ${fields.submitBy},
                      hrdc_email_sent_at = now()
      WHERE id = ${dealId}`;
    await writeAudit({
      userId: viewer.id,
      action: "update",
      entity: "deal",
      entityId: dealId,
      before: { hrdc_deadline_date: now.deadline },
      // No address and no participants: the audit log is never erased.
      after: {
        hrdc_email: "sent",
        hrdc_deadline_date: fields.submitBy,
        programme: fields.programme,
        programme_code: fields.programmeCode,
      },
    });
    await syncHrdcDeadlineTask(
      {
        id: dealId,
        personId: now.person_id,
        ownerUserId: now.owner_user_id,
        pipeline: now.pipeline,
        stage: now.stage,
        fundingType: now.funding_type,
        hrdcDeadlineDate: fields.submitBy,
        hrdcGrantRef: now.hrdc_grant_ref,
      },
      viewer,
    );
    if (now.stage === "new") await advanceHrdc(dealId, viewer);
  });
  return { kind: "sent" };
}

// "We've emailed you…": so only after the email, with the date it named.
export async function sendHrdcWhatsApp(
  dealId: string,
  viewer: Viewer,
  o: WatiOpts,
): Promise<ReplyResult | { kind: "forbidden" }> {
  if (!canWriteDealIn(viewer, "corporate")) return { kind: "forbidden" };
  const deal = await loadDeal(dealId);
  if (!deal) return { kind: "not_found" };
  const invalid = (message: string): ReplyResult => ({
    kind: "invalid",
    message,
  });
  if (!deal.hrdc_email_sent_at || !deal.deadline)
    return invalid("Send the grant email first.");
  if (deal.stage === "won" || deal.stage === "lost")
    return invalid("This deal is closed.");
  if (deal.deadline < deal.today)
    return invalid(
      "The submit-by date has passed. Send the grant email again with a new date.",
    );
  if (!deal.programme) return invalid("Set the course on this deal first.");
  const thread = await personThread(viewer, deal.person_id);
  if (thread.kind === "no_phone")
    return invalid("The contact has no phone number. Add one on their page.");
  if (thread.kind === "number_taken")
    return invalid(
      "This phone number's WhatsApp chat belongs to another person in the CRM. Check for a duplicate first.",
    );
  if (thread.kind === "not_found") return { kind: "not_found" };
  return deliverTemplate(o, viewer, thread.conversationId, WHATSAPP_TEMPLATE, [
    { name: "name", value: deal.name },
    { name: "programme", value: deal.programme },
    { name: "submit_by", value: formatDate(deal.deadline) },
  ]);
}
