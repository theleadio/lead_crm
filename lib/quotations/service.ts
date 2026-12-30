// Company quotations without HRDC (Shawn, 29-30 Dec 2026). A company asks on
// its own page, staff check the request and send the Bukku quotation, and the
// company pays later from a private link: online, or by bank transfer with a
// slip. Nothing is emailed until staff press Check and send, and no seat is
// held until the company starts paying.
import { randomBytes } from "node:crypto";
import { writeAudit } from "../audit.ts";
import {
  canWriteDealIn,
  permissionFor,
  type Viewer,
} from "../auth/permissions.ts";
import {
  addContact,
  addQuote,
  BukkuError,
  findContacts,
  findProduct,
  getQuote,
  quotePdf,
  quotesOf,
  type Bukku,
} from "../bukku/client.ts";
import { emailConfirmedSeat } from "../classes/onboarding.ts";
import { autoWonForEnrolment } from "../deals/auto-won.ts";
import { BUKKU_PRODUCTS } from "../deals/hrdc-bukku.ts";
import { isValidEmail } from "../format/email.ts";
import { formatDate, formatDateRange } from "../format/date.ts";
import { normalizePhoneE164 } from "../format/phone.ts";
import {
  appBase,
  checkoutConfigured,
  senFromMyr,
  type CheckoutPort,
} from "../payments/checkout.ts";
import { canRecordPayment, recordManualPayment } from "../payments/service.ts";
import { isUuid } from "../people/service.ts";
import { captureLead } from "../public/leads.ts";
import { findOrAddCompany, saveBilling } from "../public/register.ts";
import { db, withTransaction } from "../sql.ts";
import { closeFollowUp, followUpKey, freeSeats } from "./lost.ts";
import { putSupportFile } from "../uploads/signer.ts";
import { verifyProof } from "../uploads/verify.ts";
import {
  billingSchema,
  companyIdsSchema,
  draftBillingSchema,
  type Billing,
} from "../validation/billing.ts";
import { leadSchema } from "../validation/public.ts";
import { billingLines, bracketsOpen } from "./address.ts";
import { classClashes, offerText, pointAtCourse } from "./clash.ts";
import { standardUnitSen } from "./price.ts";

type Env = Record<string, string | undefined>;
const REPLY_TO = "hi@thelead.io";
const myr = (sen: number) => (sen / 100).toFixed(2);
const rm = (amount: string | number) =>
  `RM${Number(amount).toLocaleString("en-MY", { minimumFractionDigits: 2 })}`;

export type Result<T = object> =
  | ({ ok: true } & T)
  | { ok: false; message: string; fields?: Record<string, string> };
const no = (message: string, fields?: Record<string, string>) => ({
  ok: false as const,
  message,
  fields,
});

export type Person = { fullName: string; email: string; phone: string };

// Staff may leave the phone out; the company's own pages ask for it.
export function checkPerson(
  p: Partial<Person>,
  phoneOptional = false,
): Record<string, string> {
  const bad: Record<string, string> = {};
  if (!p.fullName?.trim()) bad.fullName = "Enter the full name";
  if (!p.email || !isValidEmail(p.email.trim()))
    bad.email = "Enter a valid email";
  const digits = (p.phone ?? "").replace(/\D/g, "").length;
  if (digits < 7 && !(phoneOptional && !p.phone?.trim()))
    bad.phone = "Enter a phone number";
  return bad;
}

const classCourse = (code: string) => db()`
  SELECT c.id, c.code, c.status, c.capacity, c.start_date::text AS start_date,
         c.end_date::text AS end_date,
         coalesce(c.price_myr, co.list_price_myr)::text AS price_myr,
         co.id AS course_id, co.name_en, co.track, co.hrdc_programme_code,
         c.capacity - class_seats_taken(c.id) AS seats_left
  FROM class c JOIN course co ON co.id = c.course_id
  WHERE lower(c.code) = lower(${code})
    AND c.is_public AND c.status IN ('open', 'few_seats', 'full')
    AND c.start_date > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date`;

export async function quotationClass(code: string) {
  const [c] = await classCourse(code);
  const sen = c && senFromMyr(String(c.price_myr ?? ""));
  if (!c || !sen) return null;
  const course = {
    track: c.track as string,
    nameEn: c.name_en as string,
  };
  return {
    code: c.code as string,
    course: c.name_en as string,
    startDate: c.start_date as string,
    endDate: c.end_date as string,
    // Sen per pax for 1, 2 and 3 or more.
    unitSen: [1, 2, 3].map((n) => standardUnitSen(course, sen, n)),
  };
}

// ---- The company asks ------------------------------------------------------

export async function requestQuotation(input: {
  // Staff only (startQuotation): SSM, TIN and phone may be left out.
  draft?: boolean;
  // Someone else who gets a copy of the quotation, such as the PIC.
  copyTo?: string;
  classCode: string;
  pax: number;
  billing: unknown;
  contact: Person;
  idempotencyKey: string;
}): Promise<Result<{ token: string }>> {
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(input.idempotencyKey))
    return no("Reload the page and try again.");
  const [replay] = await db()`
    SELECT token FROM company_quotation
    WHERE idempotency_key = ${input.idempotencyKey}`;
  if (replay) return { ok: true, token: replay.token as string };

  const fields = checkPerson(input.contact, input.draft);
  const copyTo = input.copyTo?.trim() ?? "";
  if (copyTo && !isValidEmail(copyTo)) fields.copyTo = "Enter a valid email";
  // Staff may leave the invoice email empty: it is the contact's then.
  const given = input.billing as Record<string, string>;
  const ownInvoiceEmail = Boolean(given.billingEmail?.trim());
  const b = (input.draft ? draftBillingSchema : billingSchema).safeParse(
    input.draft && !ownInvoiceEmail
      ? { ...given, billingEmail: input.contact.email }
      : input.billing,
  );
  if (b.success && bracketsOpen(b.data.companyName))
    fields.companyName = "A bracket is not closed";
  if (!b.success)
    for (const i of b.error.issues)
      fields[String(i.path[0])] =
        i.message === "required" ? "Required" : "Check this";
  // A wrong contact email is said once, not again under the empty box.
  if (input.draft && !ownInvoiceEmail && fields.email)
    delete fields.billingEmail;
  const pax = input.pax;
  if (!Number.isInteger(pax) || pax < 1 || pax > 1000)
    fields.pax = "Enter the number of pax";
  if (!b.success || Object.keys(fields).length)
    return no("Please check the highlighted fields.", fields);

  const [cls] = await classCourse(input.classCode);
  const classSen = cls && senFromMyr(String(cls.price_myr ?? ""));
  if (!cls || !classSen)
    return no("This class isn't open for quotations. Please email us.");
  if (pax > (cls.seats_left as number))
    return no(
      `This class has ${cls.seats_left} seats left. Ask for fewer, or email us.`,
      { pax: "Not enough seats" },
    );
  const unit = standardUnitSen(
    { track: cls.track as string, nameEn: cls.name_en as string },
    classSen,
    pax,
  );

  const contact = leadSchema.parse({
    fullName: input.contact.fullName,
    email: input.contact.email,
    phone: input.contact.phone,
    companyName: b.data.companyName,
    classCode: cls.code,
    formName: `quotation:${cls.code}`,
    idempotencyKey: input.idempotencyKey,
  });
  const lead = await captureLead(
    { ...contact, createDeal: true, headcount: null },
    { landingUrl: null, referrer: null },
    { adoptNoCourse: true },
  );
  const token = randomBytes(24).toString("base64url");
  await withTransaction(async () => {
    const sql = db();
    const companyId = await findOrAddCompany(b.data);
    await sql`
      INSERT INTO company_membership (person_id, company_id, is_hr_contact, is_billing_contact)
      VALUES (${lead.personId}, ${companyId}, true, true)
      ON CONFLICT (person_id, company_id) WHERE end_date IS NULL DO NOTHING`;
    await sql`
      INSERT INTO company_quotation (token, idempotency_key, class_id, deal_id,
        contact_id, company_id, billing, contact, pax, unit_price_myr)
      VALUES (${token}, ${input.idempotencyKey}, ${cls.id}, ${lead.dealId},
        ${lead.personId}, ${companyId}, ${sql.json(b.data)},
        ${sql.json({ fullName: contact.fullName, email: input.contact.email.trim(), phone: input.contact.phone.trim(), ...(copyTo && { copyTo }) })},
        ${pax}, ${myr(unit)})
      ON CONFLICT (idempotency_key) DO NOTHING`;
    await sql`
      UPDATE deal SET company_id = ${companyId}, funding_type = 'company',
        headcount = ${pax}, amount_myr = ${myr(unit * pax)}
      WHERE id = ${lead.dealId} AND stage NOT IN ('won', 'lost')`;
  });
  const [row] = await db()`
    SELECT token FROM company_quotation
    WHERE idempotency_key = ${input.idempotencyKey}`;
  return { ok: true, token: row.token as string };
}

// ---- Reading ---------------------------------------------------------------

const rows = (where: { id?: string; token?: string } = {}) => db()`
  SELECT q.id, q.version, q.token, q.status, q.pax, q.billing, q.attendees,
         q.unit_price_myr::text AS unit, (q.unit_price_myr * q.pax)::text AS total,
         q.sent_number, q.sent_link, q.bukku_quote_number, q.slip_key,
         q.deal_id, q.contact_id, q.company_id, q.class_id, q.enrolment_ids,
         c.course_id, c.status AS class_status, d.stage AS deal_stage,
         q.bukku_quote_id::float8 AS bukku_quote_id,
         q.bukku_quote_unit_myr::text AS quote_unit,
         q.created_at, q.updated_at,
         q.contact,
         c.code AS class_code, c.start_date::text AS start_date,
         c.end_date::text AS end_date, co.name_en AS course,
         co.hrdc_programme_code,
         EXISTS (SELECT 1 FROM payment pay
                 WHERE pay.enrolment_id = q.enrolment_ids[1]
                   AND pay.status = 'succeeded') AS has_payment,
         EXISTS (SELECT 1 FROM enrolment e
                 WHERE e.id = ANY (q.enrolment_ids)
                   AND e.status IN ('reserved', 'payment_pending')
                   AND e.seat_reserved_until > now()) AS holding
  FROM company_quotation q
  JOIN class c ON c.id = q.class_id
  JOIN course co ON co.id = c.course_id
  JOIN deal d ON d.id = q.deal_id
  WHERE (${where.id ?? null}::uuid IS NULL OR q.id = ${where.id ?? null}::uuid)
    AND (${where.token ?? null}::text IS NULL OR q.token = ${where.token ?? null})
  ORDER BY q.created_at DESC
  LIMIT 200`;

const movedFrom = (r: Record<string, unknown>) => {
  const sentStart = (r.contact as { sentStart?: string }).sentStart;
  return r.sent_number && sentStart && sentStart !== r.start_date
    ? sentStart
    : null;
};

// Why nothing more may be sent or paid on it.
const stopped = (q: { classCancelled: boolean; dealLost: boolean }) =>
  q.classCancelled
    ? "This class was cancelled. Cancel this quotation, or make one for another class."
    : q.dealLost
      ? "Its deal is marked Lost. Reopen the deal first, or cancel this quotation."
      : null;

function view(r: Record<string, unknown>) {
  const paid = r.status === "paid" || (r.has_payment as boolean);
  return {
    id: r.id as string,
    version: r.version as number,
    token: r.token as string,
    status: (paid ? "paid" : r.status) as
      "requested" | "sending" | "sent" | "slip_received" | "paid" | "void",
    pax: r.pax as number,
    // Kept when the number of pax changes, to fill the boxes again.
    savedNames: (r.attendees as Person[] | null) ?? [],
    unit: r.unit as string,
    total: r.total as string,
    billing: r.billing as Billing,
    // Names count only when there is one for every pax.
    attendees:
      (r.attendees as Person[] | null)?.length === r.pax
        ? (r.attendees as Person[])
        : null,
    number: (r.sent_number as string | null) ?? null,
    // Sent before the pax changed: the company still has these.
    replaced: (r.contact as { replaced?: string[] }).replaced ?? [],
    link: (r.sent_link as string | null) ?? null,
    bukkuNumber: (r.bukku_quote_number as string | null) ?? null,
    // Set while a quotation made for preview waits for Confirm and send.
    preview:
      r.bukku_quote_number &&
      r.bukku_quote_number !== r.sent_number &&
      r.quote_unit
        ? {
            number: r.bukku_quote_number as string,
            unit: r.quote_unit as string,
            product:
              (r.contact as { quoteProduct?: string }).quoteProduct ?? "",
          }
        : null,
    quoteProduct: (r.contact as { quoteProduct?: string }).quoteProduct ?? "",
    hasSlip: Boolean(r.slip_key),
    dealId: r.deal_id as string,
    contactId: r.contact_id as string,
    classId: r.class_id as string,
    courseId: r.course_id as string,
    classCancelled: r.class_status === "cancelled",
    dealLost: r.deal_stage === "lost",
    // The class moved after it was sent: the company's copy has the old date.
    movedFrom: movedFrom(r),
    classCode: r.class_code as string,
    course: r.course as string,
    startDate: r.start_date as string,
    endDate: r.end_date as string,
    contactName: (r.contact as Person).fullName,
    contactEmail: (r.contact as Person).email,
    contactPhone: (r.contact as Person).phone,
    copyTo: (r.contact as { copyTo?: string }).copyTo ?? "",
    idsMissing:
      !(r.billing as Billing).registrationNo || !(r.billing as Billing).tin,
    createdAt: (r.created_at as Date).toISOString(),
    product: BUKKU_PRODUCTS[r.hrdc_programme_code as string] ?? "",
  };
}
export type Quotation = ReturnType<typeof view>;

const TOKEN = /^[A-Za-z0-9_-]{32}$/;
export async function quotationByToken(
  token: string,
): Promise<Quotation | null> {
  if (!TOKEN.test(token)) return null;
  const [r] = await rows({ token });
  return r ? view(r) : null;
}

// Who may set the price and send (Shawn, 30 Dec 2026): the finance role, and
// the people named in app_setting 'quotation_senders' (a JSON list of app_user
// ids, so no name sits in the code). No other role, super admin included.
// Marking paid stays with those who record payments.
export async function canSendQuotation(v: Viewer): Promise<boolean> {
  if (v.role === "finance") return true;
  const [named] = await db()`
    SELECT 1 FROM app_setting
    WHERE key = 'quotation_senders' AND value ? ${v.id}`;
  return Boolean(named);
}
// Cancel only: a super admin may too (Shawn, 30 Dec 2026).
export const canCancelQuotation = async (v: Viewer) =>
  v.role === "super_admin" || (await canSendQuotation(v));
// Preview and read the PDF before it goes: a super admin too (Shawn, 30 Dec
// 2026). Price and send stay with those above.
export const canPreviewQuotation = canCancelQuotation;
export const canSeeQuotations = (v: Viewer) =>
  permissionFor(v, "deal", "read").allowed;

export async function listQuotations(viewer: Viewer): Promise<Quotation[]> {
  if (!canSeeQuotations(viewer)) return [];
  return (await rows()).map(view);
}

export async function quotationById(
  id: string,
  viewer: Viewer,
): Promise<Quotation | null> {
  if (!canSeeQuotations(viewer) || !isUuid(id)) return null;
  const [r] = await rows({ id });
  return r ? view(r) : null;
}

// ---- The staff reminder ----------------------------------------------------

export const FOLLOW_UP_DAYS = 3;

// For whoever sent it, three days later. Staff only: nothing goes out.
async function openFollowUp(q: Quotation, number: string, senderId: string) {
  await closeFollowUp(q.id);
  await db()`
    INSERT INTO task (type, title, person_id, deal_id, assigned_user_id,
                      due_at, source_key, created_by)
    VALUES ('follow_up',
      ${`Follow up quotation ${number}: ${q.billing.companyName}, not paid after ${FOLLOW_UP_DAYS} days`},
      ${q.contactId}, ${q.dealId}, ${senderId},
      now() + make_interval(days => ${FOLLOW_UP_DAYS}),
      ${followUpKey(q.id) + number}, ${senderId})
    ON CONFLICT DO NOTHING`;
}

// ---- Change pax, or cancel -------------------------------------------------

// Why this one can't be changed or cancelled now.
function locked(r: Record<string, unknown>, q: Quotation): string | null {
  if (q.status === "paid") return "This quotation is already paid.";
  if (q.status === "void") return "This quotation is already cancelled.";
  if (q.status === "slip_received")
    return "A transfer slip has arrived. Check it before changing anything.";
  if (q.status === "sending") return "It is being sent. Try again shortly.";
  if (r.holding)
    return "The company is paying online right now. Try again after its seat hold ends (up to 24 hours).";
  return null;
}

// The price follows the live price rules for the new number. It waits for a
// new preview and Confirm, and can't be paid until then.
export async function changePax(
  input: { id: string; version: number; pax: number },
  viewer: Viewer,
): Promise<Result> {
  if (!(await canSendQuotation(viewer)))
    return no("Only finance and the named sender can change the pax.");
  if (!isUuid(input.id)) return no("Quotation not found.");
  if (!Number.isInteger(input.pax) || input.pax < 1 || input.pax > 1000)
    return no("Enter the number of pax.");
  const [r] = await rows({ id: input.id });
  if (!r) return no("Quotation not found.");
  const q = view(r);
  const why = locked(r, q);
  if (why) return no(why);
  if (input.pax === q.pax) return no("That is the same number of pax.");
  const [cls] = await classCourse(q.classCode);
  const classSen = cls && senFromMyr(String(cls.price_myr ?? ""));
  if (!cls || !classSen) return no("This class isn't open for quotations.");
  if (input.pax > (cls.seats_left as number))
    return no(`This class has ${cls.seats_left} seats left.`);
  const unit = standardUnitSen(
    { track: cls.track as string, nameEn: cls.name_en as string },
    classSen,
    input.pax,
  );
  const names = q.savedNames.slice(0, input.pax);
  return withTransaction(async (): Promise<Result> => {
    const sql = db();
    const [mine] = await sql`
      UPDATE company_quotation
      SET pax = ${input.pax}, unit_price_myr = ${myr(unit)},
          status = 'requested', bukku_quote_unit_myr = NULL,
          -- No longer "sent": its number is kept only to be voided by hand.
          sent_number = NULL, sent_link = NULL,
          contact = contact || ${sql.json({
            replaced: [...q.replaced, ...(q.number ? [q.number] : [])],
          })},
          attendees = ${names.length ? sql.json(names) : null},
          updated_at = now(), version = version + 1
      WHERE id = ${q.id} AND version = ${input.version}
        AND status IN ('requested', 'sent')
      RETURNING id`;
    if (!mine) return no("Someone else changed this. Reload the page.");
    await freeSeats(q.id);
    await closeFollowUp(q.id);
    await sql`
      UPDATE deal SET headcount = ${input.pax},
             amount_myr = ${myr(unit * input.pax)}
      WHERE id = ${q.dealId} AND stage NOT IN ('won', 'lost')`;
    await writeAudit({
      userId: viewer.id,
      action: "update",
      entity: "deal",
      entityId: q.dealId,
      before: { quotation_pax: q.pax, amount_myr: q.total },
      after: { quotation_pax: input.pax, amount_myr: myr(unit * input.pax) },
    });
    return { ok: true };
  });
}

// Its link stops working and nothing is emailed. The Bukku document is voided
// by hand; the deal stays open for staff to close.
export async function cancelQuotation(
  input: { id: string; version: number },
  viewer: Viewer,
): Promise<Result> {
  if (!(await canCancelQuotation(viewer)))
    return no("Only finance, the named sender or a super admin can cancel.");
  if (!isUuid(input.id)) return no("Quotation not found.");
  const [r] = await rows({ id: input.id });
  if (!r) return no("Quotation not found.");
  const q = view(r);
  const why = locked(r, q);
  if (why) return no(why);
  return withTransaction(async (): Promise<Result> => {
    const sql = db();
    const [mine] = await sql`
      UPDATE company_quotation
      SET status = 'void', updated_at = now(), version = version + 1
      WHERE id = ${q.id} AND version = ${input.version}
        AND status IN ('requested', 'sent')
      RETURNING id`;
    if (!mine) return no("Someone else changed this. Reload the page.");
    await freeSeats(q.id);
    await closeFollowUp(q.id);
    await writeAudit({
      userId: viewer.id,
      action: "update",
      entity: "deal",
      entityId: q.dealId,
      before: {
        quotation: q.number ?? q.bukkuNumber,
        quotation_status: q.status,
      },
      after: { quotation_status: "void" },
    });
    return { ok: true };
  });
}

export async function openClasses() {
  const found = await db()`
    SELECT c.code, co.name_en AS course, c.start_date::text AS start_date
    FROM class c JOIN course co ON co.id = c.course_id
    WHERE c.is_public AND c.status IN ('open', 'few_seats')
      AND c.start_date > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
      AND coalesce(c.price_myr, co.list_price_myr) > 0
    ORDER BY c.start_date, co.name_en`;
  return found.map((c) => ({
    code: c.code as string,
    label: `${c.course} · ${formatDate(c.start_date as string)} · ${c.code}`,
  }));
}

// ---- Staff check and send --------------------------------------------------

// Everyone the quotation email goes to.
export const recipients = (q: {
  contactEmail: string;
  billing: Billing;
  copyTo: string;
}) => [
  ...new Set(
    [q.contactEmail, q.billing.billingEmail, q.copyTo]
      .filter(Boolean)
      .map((e) => e.toLowerCase()),
  ),
];

export type SendResult = Result<{ number: string; pdf: boolean }>;

export async function sendQuotation(
  input: {
    id: string;
    version: number;
    unitPrice: string;
    product: string;
    // Left out, the copy address already saved stays.
    copyTo?: string;
    // A quotation Bukku already has, confirmed by staff.
    useQuoteId?: number | null;
    // Make it in Bukku to look at; nothing is emailed.
    preview?: boolean;
    // The previewed number staff confirmed: that one goes, or nothing does.
    expect?: string;
  },
  viewer: Viewer,
  deps: { bukku: Bukku | null; env?: Env; fetchImpl?: typeof fetch },
): Promise<
  SendResult & {
    existing?: { id: number; number: string };
    // Made for an earlier preview and now unused.
    stale?: string;
  }
> {
  const sender = await canSendQuotation(viewer);
  if (!sender && !(input.preview && (await canPreviewQuotation(viewer))))
    return no("Only finance and the named sender can send quotations.");
  if (!isUuid(input.id)) return no("Quotation not found.");
  const env = deps.env ?? process.env;
  const bukku = deps.bukku;
  if (!bukku) return no("Bukku isn't connected on this site.");
  const base = appBase(env);
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM || !base)
    return no("Email isn't set up on this site.");
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(input.unitPrice.trim()))
    return no("Enter the price per pax like 3380 or 3380.00.");
  let unitSen = senFromMyr(input.unitPrice.trim());
  if (!unitSen) return no("Enter a price above zero.");
  if (!input.product.trim()) return no("Pick the Bukku product.");
  const typed = sender ? input.copyTo?.trim() : undefined;
  if (typed && !isValidEmail(typed))
    return no("The copy address isn't a valid email.");

  const [r] = await rows({ id: input.id });
  if (!r) return no("Quotation not found.");
  const q = view(r);
  if (q.status === "paid" || q.status === "void")
    return no("This quotation is closed.");
  if (!sender) {
    // Someone's preview is there to read: never a second one over it.
    if (q.preview) return { ok: true, number: q.preview.number, pdf: false };
    if (q.status === "sent")
      return no("Only finance and the named sender can send again.");
    // At the price already set, whatever was posted.
    unitSen = senFromMyr(q.unit)!;
  }
  const stop = stopped(q);
  if (stop) return no(`${stop} Nothing was sent.`);
  if (q.status === "slip_received")
    return no(
      "A transfer slip has arrived. Check it before changing anything.",
    );
  if (r.holding)
    return no(
      "The company is paying online right now. Try again after its seat hold ends (up to 24 hours).",
    );
  // Takes the row: a second press, or a stale screen, stops here.
  const [mine] = await db()`
    UPDATE company_quotation
    SET status = 'sending', version = version + 1, updated_at = now()
    WHERE id = ${q.id} AND version = ${input.version}
      AND (status IN ('requested', 'sent')
           OR (status = 'sending' AND updated_at < now() - interval '5 minutes'))
    RETURNING id`;
  if (!mine) return no("Someone else changed this. Reload the page.");
  const back = r.sent_number ? "sent" : "requested";
  const release = () =>
    db()`UPDATE company_quotation SET status = ${back}, updated_at = now()
         WHERE id = ${q.id} AND status = 'sending'`;

  try {
    const b = q.billing;
    const [today] = await db()`
      SELECT (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date::text AS d`;
    // Made earlier but the email didn't go: send that one, not a second.
    const unsent =
      r.bukku_quote_id &&
      r.bukku_quote_number !== r.sent_number &&
      senFromMyr(String(r.quote_unit)) === unitSen &&
      (!q.quoteProduct || q.quoteProduct === input.product);
    let quote = unsent
      ? await getQuote(bukku, r.bukku_quote_id as number)
      : null;
    if (quote?.status === "void") quote = null;
    if (!input.preview && input.expect && quote?.number !== input.expect) {
      await release();
      return no("Something changed since the preview. Preview it again.");
    }
    // An earlier preview about to be replaced.
    const stale =
      !quote && r.bukku_quote_number !== r.sent_number
        ? ((r.bukku_quote_number as string | null) ?? undefined)
        : undefined;
    if (!quote) {
      const contacts = await findContacts(bukku, b.companyName);
      if (contacts.length > 1) {
        await release();
        return no(
          `Bukku has more than one customer called ${b.companyName}. Merge them there first.`,
        );
      }
      if (input.useQuoteId) {
        const found = await getQuote(bukku, input.useQuoteId);
        if (
          found.status === "void" ||
          found.contact_id !== contacts[0]?.id ||
          Math.round(found.amount * 100) !== unitSen * q.pax
        ) {
          await release();
          return no("That Bukku quotation doesn't match this request.");
        }
        quote = found;
      } else {
        const product = await findProduct(bukku, input.product);
        if (!product?.sale_account_id || !product.sale_tax_code_id) {
          await release();
          return no(
            `Bukku has no product called ${input.product} with an account and a tax code.`,
          );
        }
        if (contacts[0]) {
          const same = (await quotesOf(bukku, contacts[0])).find(
            (x) =>
              x.date === today.d &&
              Math.round(x.amount * 100) === unitSen * q.pax &&
              x.number !== r.sent_number &&
              x.number !== r.bukku_quote_number,
          );
          if (same) {
            await release();
            return {
              ...no(
                `Bukku already has ${same.number} for this company with this total today. Void it in Bukku and press again, or tick the box to use it.`,
              ),
              existing: { id: same.id, number: same.number },
            };
          }
        }
        const contact =
          contacts[0] ??
          (await addContact(bukku, {
            code: `CRM-${(r.company_id as string).slice(0, 8).toUpperCase()}`,
            name: b.companyName,
            regNo: b.registrationNo,
            email: b.billingEmail,
            phone: normalizePhoneE164(q.contactPhone),
          }));
        quote = await addQuote(bukku, {
          contactId: contact.id,
          // The address just typed, not the one Bukku may have saved.
          billingParty: billingLines(b).join("\n"),
          date: today.d as string,
          title: `${q.course} (${formatDateRange(q.startDate, q.endDate)})`,
          product,
          quantity: q.pax,
          unitPrice: unitSen / 100,
        });
      }
    }
    await db()`
      UPDATE company_quotation
      SET bukku_quote_id = ${quote.id}, bukku_quote_number = ${quote.number},
          bukku_quote_link = ${quote.short_link},
          bukku_quote_unit_myr = ${myr(unitSen)},
          contact = contact || ${db().json({ quoteProduct: input.product, copyTo: typed ?? q.copyTo })}
      WHERE id = ${q.id}`;
    if (input.preview) {
      await release();
      return { ok: true, number: quote.number, pdf: false, stale };
    }

    const pdf = await quotePdf(bukku, quote);
    const total = myr(unitSen * q.pax);
    const link = `${base}/quotation/view/${q.token}`;
    const lines = [
      `Hi ${q.contactName},`,
      ``,
      `Here is your quotation ${quote.number} for ${b.companyName}.`,
      `${q.course}, ${formatDateRange(q.startDate, q.endDate)}`,
      `${q.pax} pax x ${rm(myr(unitSen))} = ${rm(total)}`,
      ...(!pdf && quote.short_link ? [``, `View it: ${quote.short_link}`] : []),
      ``,
      `To add your attendees and pay (online or by bank transfer):`,
      link,
      ``,
      bukku.remarks,
      ``,
      `Seats are confirmed once payment is received.`,
      ``,
      `LEAD`,
    ];
    const copyTo = typed ?? q.copyTo;
    const to = recipients({ ...q, copyTo });
    const res = await (deps.fetchImpl ?? fetch)(
      "https://api.resend.com/emails",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.RESEND_API_KEY}`,
          "Content-Type": "application/json",
          "Idempotency-Key": `quotation-${q.id}-${quote.id}`,
        },
        body: JSON.stringify({
          from: env.EMAIL_FROM,
          to,
          reply_to: REPLY_TO,
          bcc: [REPLY_TO],
          subject: `Quotation ${quote.number}: ${q.course}`,
          text: lines.join("\n"),
          attachments: pdf
            ? [
                {
                  filename: `Quotation-${quote.number.replace(/[^\w-]/g, "-")}.pdf`,
                  content: Buffer.from(pdf).toString("base64"),
                },
              ]
            : [],
        }),
        signal: AbortSignal.timeout(20_000),
      },
    ).catch(() => null);
    if (!res?.ok) {
      await release();
      return no(
        res
          ? `${quote.number} is made in Bukku, but the email failed and nothing was emailed. Press Confirm and send again.`
          : `${quote.number} is made in Bukku, but the email service did not answer, so it may or may not have gone. Press Confirm and send again.`,
      );
    }
    await withTransaction(async () => {
      const sql = db();
      await sql`
        UPDATE company_quotation
        SET status = 'sent', unit_price_myr = ${myr(unitSen)},
            sent_number = ${quote.number}, sent_link = ${quote.short_link},
            sent_at = now(), sent_by = ${viewer.id}, updated_at = now(),
            contact = contact || ${sql.json({ copyTo, sentStart: q.startDate })},
            version = version + 1
        WHERE id = ${q.id}`;
      await openFollowUp(q, quote.number, viewer.id);
      await sql`
        UPDATE deal SET amount_myr = ${total}
        WHERE id = ${q.dealId} AND stage NOT IN ('won', 'lost')`;
      await writeAudit({
        userId: viewer.id,
        action: "update",
        entity: "deal",
        entityId: q.dealId,
        before: { quotation: q.number, amount_myr: q.total },
        after: { quotation: quote.number, amount_myr: total },
      });
    });
    return { ok: true, number: quote.number, pdf: Boolean(pdf) };
  } catch (e) {
    await release();
    if (!(e instanceof BukkuError)) throw e;
    console.error(e.message);
    return no(
      e.refused
        ? `Bukku refused it${e.fields.length ? ` (${e.fields.join(", ")})` : ""}. Nothing was sent.`
        : "Bukku did not answer. Nothing was sent. Check in Bukku before trying again.",
    );
  }
}

// The Bukku document itself, for staff to read before (and after) sending.
// Without the PDF, the link to Bukku's own page of it.
export async function quotationPdf(
  id: string,
  viewer: Viewer,
  bukku: Bukku | null,
): Promise<{ pdf: Uint8Array | null; link: string | null } | null> {
  if (!bukku || !isUuid(id) || !(await canPreviewQuotation(viewer)))
    return null;
  const [r] = await rows({ id });
  if (!r?.bukku_quote_id) return null;
  try {
    const quote = await getQuote(bukku, r.bukku_quote_id as number);
    return { pdf: await quotePdf(bukku, quote), link: quote.short_link };
  } catch (e) {
    if (!(e instanceof BukkuError)) throw e;
    console.error(e.message);
    return null;
  }
}

// ---- The company pays ------------------------------------------------------

// Every pax, each with their own email and phone.
function checkAttendees(people: Person[], pax: number, phoneOptional = false) {
  const fields: Record<string, string> = {};
  if (people.length !== pax)
    return { error: `Enter all ${pax} attendees.`, fields, clean: [] };
  const seen = new Set<string>();
  // The CRM knows a person by email or phone, so two can't share either.
  const phones = new Set<string>();
  people.forEach((p, i) => {
    for (const [k, v] of Object.entries(checkPerson(p, phoneOptional)))
      fields[`${k}_${i}`] = v;
    const email = p.email?.trim().toLowerCase();
    if (email && seen.has(email))
      fields[`email_${i}`] = "Each person needs their own email";
    seen.add(email);
    const phone =
      normalizePhoneE164(p.phone ?? "") ?? (p.phone ?? "").replace(/\D/g, "");
    if (phone && phones.has(phone))
      fields[`phone_${i}`] = "Each person needs their own phone number";
    phones.add(phone);
  });
  const clean = people.map((p) => ({
    fullName: p.fullName.trim().replace(/\s+/g, " ").slice(0, 200),
    email: p.email.trim().slice(0, 254),
    phone: p.phone.trim().slice(0, 50),
  }));
  const error = Object.keys(fields).length
    ? "Please check the highlighted fields."
    : null;
  return { error, fields, clean };
}

// Names may go in before or after the quotation is sent, by the company or by
// staff; payment still waits for the send.
export async function saveAttendees(
  token: string,
  people: Person[],
  phoneOptional = false,
): Promise<Result> {
  const q = await quotationByToken(token);
  if (!q || !["requested", "sent", "slip_received"].includes(q.status))
    return no("This quotation can't be changed right now.");
  const { error, fields, clean } = checkAttendees(people, q.pax, phoneOptional);
  if (error) return no(error, fields);
  await db()`
    UPDATE company_quotation
    SET attendees = ${db().json(clean)}, updated_at = now(), version = version + 1
    WHERE token = ${token}`;
  return { ok: true };
}

export async function saveStaffAttendees(
  token: string,
  people: Person[],
  viewer: Viewer,
): Promise<Result> {
  if (!canStartQuotation(viewer))
    return no("Your role can't change quotations.");
  return saveAttendees(token, noPhone(people), true);
}

// The company's name and address put right before (or after) sending. A
// quotation already made in Bukku is not reused: the next send makes a new one.
export async function updateCompany(
  input: { id: string; version: number } & Record<
    "companyName" | "street" | "postcode" | "city" | "state" | "billingEmail",
    string
  >,
  viewer: Viewer,
): Promise<Result> {
  if (!(await canSendQuotation(viewer)))
    return no("Only finance and the named sender can change company details.");
  if (!isUuid(input.id)) return no("Quotation not found.");
  const [r] = await rows({ id: input.id });
  if (!r) return no("Quotation not found.");
  const q = view(r);
  if (q.status !== "requested" && q.status !== "sent")
    return no("This quotation can't be changed right now.");
  const p = draftBillingSchema.safeParse({ ...q.billing, ...input });
  if (!p.success)
    return no(
      `Please check: ${p.error.issues.map((i) => String(i.path[0])).join(", ")}.`,
    );
  if (bracketsOpen(p.data.companyName))
    return no("A bracket in the company name is not closed.");
  const address = billingLines(p.data).join(", ");
  return withTransaction(async (): Promise<Result> => {
    const sql = db();
    const [mine] = await sql`
      UPDATE company_quotation
      SET billing = ${sql.json(p.data)}, bukku_quote_unit_myr = NULL,
          updated_at = now(), version = version + 1
      WHERE id = ${q.id} AND version = ${input.version}
      RETURNING company_id`;
    if (!mine) return no("Someone else changed this. Reload the page.");
    // The CRM's company record follows only if it still carries the old name.
    await sql`
      UPDATE company
      SET legal_name = ${p.data.companyName}, billing_address = ${address},
          billing_email = ${p.data.billingEmail}
      WHERE id = ${mine.company_id} AND legal_name = ${q.billing.companyName}`;
    await writeAudit({
      userId: viewer.id,
      action: "update",
      entity: "deal",
      entityId: q.dealId,
      before: { billing: q.billing },
      after: { billing: p.data },
    });
    return { ok: true };
  });
}

// SSM and TIN filled in later, by the company or by staff.
export async function saveCompanyIds(
  token: string,
  input: { registrationNo: string; tin: string },
): Promise<Result> {
  const q = await quotationByToken(token);
  if (!q || q.status === "void" || q.status === "sending")
    return no("This quotation can't be changed right now.");
  const p = companyIdsSchema.safeParse(input);
  if (!p.success)
    return no(
      "Please check the highlighted fields.",
      Object.fromEntries(
        p.error.issues.map((i) => [String(i.path[0]), "Check this"]),
      ),
    );
  await withTransaction(async () => {
    const sql = db();
    const [mine] = await sql`
      UPDATE company_quotation
      SET billing = billing || ${sql.json(p.data)}, updated_at = now(),
          version = version + 1
      WHERE token = ${token} RETURNING company_id, enrolment_ids`;
    // An order already made: its e-invoice details get them too.
    await sql`
      UPDATE enrolment_billing
      SET registration_no = ${p.data.registrationNo}, tin = ${p.data.tin},
          updated_at = now()
      WHERE enrolment_id = ANY (${(mine.enrolment_ids as string[] | null) ?? []})`;
    // Only fills a company record that has no number yet.
    await sql`
      UPDATE company SET registration_no = ${p.data.registrationNo}
      WHERE id = ${mine.company_id} AND coalesce(registration_no, '') = ''`;
  });
  return { ok: true };
}

// ---- Staff start one in the CRM --------------------------------------------

export const canStartQuotation = (v: Viewer) => canWriteDealIn(v, "individual");

// Staff type "-" or "N/A" to say there is none.
const none = (v: string) =>
  /^\s*(-+|n\.?\s*\/?\s*a\.?|nil|none|tiada)?\s*$/i.test(v) ? "" : v;
const noPhone = (people: Person[]) =>
  people.map((p) => ({ ...p, phone: none(p.phone) }));

// The same rules as the company's own form; it still waits for Check and send.
// Names are all or none.
export async function startQuotation(
  input: Parameters<typeof requestQuotation>[0] & {
    attendees: Person[];
    // Staff were told of the other quotation and want this one as well.
    anyway?: boolean;
    // Moved off the HRDC board: its quotation belongs on the same deal.
    fromDeal?: string;
  },
  viewer: Viewer,
): Promise<Result<{ token: string; id: string }>> {
  if (!canStartQuotation(viewer))
    return no("Your role can't start quotations.");
  const named = input.attendees.some((p) =>
    [p.fullName, p.email, p.phone].some((v) => v.trim()),
  );
  const billing = input.billing as Record<string, string>;
  input = {
    ...input,
    billing: {
      ...billing,
      registrationNo: none(billing.registrationNo ?? ""),
      tin: none(billing.tin ?? ""),
      sstNo: none(billing.sstNo ?? ""),
    },
    contact: noPhone([input.contact])[0],
    attendees: noPhone(input.attendees),
  };
  // Checked first, so a mistake in a name doesn't leave half a request.
  if (named) {
    const { error, fields } = checkAttendees(input.attendees, input.pax, true);
    if (error) return no(error, fields);
  }
  const company = (input.billing as Record<string, string>).companyName ?? "";
  // A second press of the same form finds its own first one: not a clash.
  const [saved] = await db()`
    SELECT 1 FROM company_quotation
    WHERE idempotency_key = ${input.idempotencyKey}`;
  const others = saved
    ? []
    : await classClashes(
        company,
        input.classCode,
        (input.billing as Record<string, string>).registrationNo,
      );
  if (others.length && !input.anyway)
    return no(
      `${company.trim()} already has, for this class: ${others.map(offerText).join("; ")}. Tick the box to make another one anyway.`,
      { anyway: "Already has one" },
    );
  if (input.fromDeal)
    await pointAtCourse(input.fromDeal, input.classCode, input.contact.email);
  const r = await requestQuotation({ ...input, draft: true });
  if (!r.ok) return r;
  if (named) {
    const saved = await saveAttendees(r.token, input.attendees, true);
    if (!saved.ok) return saved;
  }
  const [q] = await db()`
    SELECT id, deal_id FROM company_quotation WHERE token = ${r.token}`;
  await writeAudit({
    userId: viewer.id,
    action: "create",
    entity: "deal",
    entityId: q.deal_id as string,
    before: null,
    after: { source: "company_quotation", startedByStaff: true },
  });
  return { ...r, id: q.id as string };
}

class Refused extends Error {}

// Reserved seats for every attendee, held 24 hours, the same shape as a
// several-person order on the payment page: the first seat carries the price,
// the contact person is the booker.
async function holdSeats(q: Quotation, contactId: string) {
  const people = q.attendees!;
  return withTransaction(async () => {
    const sql = db();
    const [cls] = await sql`
      SELECT id, status, capacity FROM class WHERE id = (
        SELECT class_id FROM company_quotation WHERE id = ${q.id}) FOR UPDATE`;
    const ids: string[] = [];
    const personIds = new Set<string>();
    let expiresAt = new Date(Date.now() + 24 * 3600_000);
    for (const [i, person] of people.entries()) {
      const { personId } = await captureLead(
        leadSchema.parse({ ...person, createDeal: false }),
        { landingUrl: null, referrer: null },
      );
      // Stripe's webhook confirms the other seats by their booker, so every
      // seat but the contact's own first one names the contact.
      if (personIds.has(personId))
        throw new Refused(
          `${person.fullName} has the same email or phone as another attendee.`,
        );
      personIds.add(personId);
      const booker = i === 0 && personId === contactId ? null : contactId;
      const price = i === 0 ? q.total : "0";
      // A seat still waiting for payment (added from the sheet, say) is this
      // order's seat now. One already paid or confirmed, or waiting on an
      // HRDC grant, is not.
      const [theirs] = await sql`
        SELECT e.id, e.status, e.deal_id, e.seat_reserved_until,
               EXISTS (SELECT 1 FROM payment pay
                       WHERE pay.enrolment_id = e.id
                         AND pay.status = 'succeeded') AS paid,
               coalesce(d.pipeline = 'corporate' OR d.funding_type = 'hrdc',
                        false) AS hrdc
        FROM enrolment e LEFT JOIN deal d ON d.id = e.deal_id
        WHERE e.person_id = ${personId} AND e.class_id = ${cls.id}
          AND e.status NOT IN ('cancelled', 'refunded', 'transferred')`;
      if (theirs) {
        const ours = theirs.deal_id === q.dealId;
        const waiting = ["reserved", "payment_pending"].includes(
          theirs.status as string,
        );
        if (!waiting || theirs.paid || (theirs.hrdc && !ours))
          throw new Refused(`${person.fullName} is already in this class.`);
        // A live hold keeps its end, so a retry gets the same payment page. A
        // payment_pending seat stays taken whatever this date says.
        const held = new Date((theirs.seat_reserved_until as string) ?? 0);
        const until = held.getTime() > Date.now() + 3600_000 ? held : expiresAt;
        if (i === 0) expiresAt = until;
        await sql`
          UPDATE enrolment SET price_paid_myr = ${price},
            booker_person_id = ${booker}, seat_reserved_until = ${until},
            deal_id = ${q.dealId}, payer_type = 'company'
          WHERE id = ${theirs.id}`;
        ids.push(theirs.id as string);
        continue;
      }
      const [made] = await sql`
        INSERT INTO enrolment (person_id, class_id, deal_id, booker_person_id,
          status, payer_type, price_paid_myr, seat_reserved_until)
        VALUES (${personId}, ${cls.id}, ${q.dealId}, ${booker}, 'reserved',
          'company', ${price}, ${expiresAt})
        RETURNING id`;
      await sql`
        INSERT INTO event_outbox (type, aggregate_type, aggregate_id, payload)
        VALUES ('EnrolmentCreated', 'enrolment', ${made.id},
          ${sql.json({ enrolmentId: made.id as string, personId, classId: cls.id as string, status: "reserved" })})`;
      await writeAudit({
        userId: null,
        action: "create",
        entity: "enrolment",
        entityId: made.id as string,
        before: null,
        after: { source: "company_quotation", status: "reserved" },
      });
      ids.push(made.id as string);
    }
    // Seats held for someone since taken off the list are freed.
    await sql`
      UPDATE enrolment SET status = 'cancelled'
      WHERE deal_id = ${q.dealId} AND class_id = ${cls.id}
        AND status = 'reserved' AND id = ANY (
          SELECT unnest(enrolment_ids) FROM company_quotation WHERE id = ${q.id})
        AND NOT id = ANY (${ids})`;
    await saveBilling(ids[0], contactId, q.billing);
    await sql`
      UPDATE company_quotation SET enrolment_ids = ${ids}, updated_at = now()
      WHERE id = ${q.id}`;
    return { ids, expiresAt, classId: cls.id as string };
  });
}

const holdFailure = (e: unknown) => {
  if (e instanceof Refused) return no(e.message);
  if ((e as { message?: string }).message?.includes("no_seats"))
    return no("The class doesn't have enough seats left. Please email us.");
  throw e;
};

const contactOf = async (q: Quotation) =>
  (await db()`SELECT contact_id FROM company_quotation WHERE id = ${q.id}`)[0]
    .contact_id as string;

export async function payOnline(
  token: string,
  deps: { checkout: CheckoutPort; env?: Env },
): Promise<Result<{ url: string }>> {
  const env = deps.env ?? process.env;
  const q = await quotationByToken(token);
  if (!q || q.status !== "sent" || stopped(q))
    return no("This quotation can't be paid now. Please email hi@thelead.io.");
  if (!q.attendees) return no("Save the attendees first.");
  if (!(await classCourse(q.classCode))[0])
    return no("This class is closed for payment. Please email us.");
  if (!checkoutConfigured(env))
    return no("Online payment isn't available. Please pay by bank transfer.");
  let held;
  try {
    held = await holdSeats(q, await contactOf(q));
  } catch (e) {
    return holdFailure(e);
  }
  const page = `${appBase(env)}/quotation/view/${q.token}`;
  const session = await deps.checkout({
    dealId: q.dealId,
    enrolmentId: held.ids[0],
    classId: held.classId,
    amountMyr: q.total,
    productName: `${q.course} (${q.number}, ${q.pax} pax)`,
    expiresAt: held.expiresAt,
    companionEnrolmentIds: held.ids.slice(1),
    successUrl: `${page}?paid=1`,
    cancelUrl: page,
  });
  if (session.kind !== "ok" || !session.url) {
    if (session.kind === "failed")
      console.error("quotation checkout failed", session.detail);
    return no("The payment page didn't open. Try again, or transfer instead.");
  }
  return { ok: true, url: session.url };
}

export async function uploadSlip(
  token: string,
  bytes: Uint8Array,
  store: (b: Uint8Array) => Promise<string> = putSupportFile,
): Promise<Result> {
  const q = await quotationByToken(token);
  if (!q || (q.status !== "sent" && q.status !== "slip_received") || stopped(q))
    return no(
      "This quotation can't take a slip now. If you have paid, email it to hi@thelead.io.",
    );
  if (!q.attendees) return no("Save the attendees first.");
  if (!verifyProof(bytes).ok) return no("Upload a photo or PDF, up to 5MB.");
  const key = await store(bytes);
  await db()`
    UPDATE company_quotation
    SET slip_key = ${key}, slip_at = now(), status = 'slip_received',
        updated_at = now(), version = version + 1
    WHERE token = ${token} AND status IN ('sent', 'slip_received')`;
  await closeFollowUp(q.id);
  return { ok: true };
}

export async function slipKey(
  id: string,
  viewer: Viewer,
): Promise<string | null> {
  if (!permissionFor(viewer, "payment", "read").allowed || !isUuid(id))
    return null;
  const [r] =
    await db()`SELECT slip_key FROM company_quotation WHERE id = ${id}`;
  return (r?.slip_key as string | null) ?? null;
}

// Finance saw the money in the bank: the seats are made (or the holds used),
// one bank-transfer payment is recorded for the order, and everyone is
// confirmed. All or nothing.
export async function markPaid(
  input: { id: string; version: number; paidOn: string },
  viewer: Viewer,
): Promise<Result> {
  if (!canRecordPayment(viewer)) return no("Your role can't record payments.");
  if (!isUuid(input.id)) return no("Quotation not found.");
  const [today] = await db()`
    SELECT (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date::text AS d`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.paidOn) || input.paidOn > today.d)
    return no("Enter the day the money arrived.");
  const [r] = await rows({ id: input.id });
  if (!r) return no("Quotation not found.");
  const q = view(r);
  if (q.status !== "sent" && q.status !== "slip_received")
    return no("This quotation isn't waiting for payment.");
  const stop = stopped(q);
  if (stop)
    return no(
      `${stop} If the money has arrived, refund it or move them to another class.`,
    );
  if (!q.attendees)
    return no("Names missing: add them, or ask the company to.");
  try {
    await withTransaction(async () => {
      const sql = db();
      const [mine] = await sql`
        UPDATE company_quotation
        SET status = 'paid', version = version + 1, updated_at = now()
        WHERE id = ${q.id} AND version = ${input.version} RETURNING contact_id`;
      if (!mine)
        throw new Refused("Someone else changed this. Reload the page.");
      const { ids } = await holdSeats(q, mine.contact_id as string);
      const [first] =
        await sql`SELECT version FROM enrolment WHERE id = ${ids[0]}`;
      const paid = await recordManualPayment(
        {
          enrolmentId: ids[0],
          method: "bank_transfer",
          amountMyr: q.total,
          referenceNo: q.number ?? undefined,
          paidOn: input.paidOn,
        },
        Number(first.version),
        viewer,
      );
      if (paid.kind !== "ok")
        throw new Refused(
          paid.kind === "no_seats"
            ? "The class is full. Move them to another date, or refund."
            : `The payment could not be recorded (${paid.kind}).`,
        );
      await sql`
        UPDATE payment SET proof_file_key = ${(r.slip_key as string | null) ?? null}
        WHERE id = ${paid.payment.paymentId}`;
      const others = await sql`
        UPDATE enrolment e SET status = 'confirmed' FROM person p
        WHERE p.id = e.person_id AND e.id = ANY (${ids.slice(1)})
          AND e.status IN ('reserved', 'payment_pending')
        RETURNING e.id, e.person_id, e.class_id, p.preferred_language AS language`;
      for (const c of others) {
        await sql`
          INSERT INTO event_outbox (type, aggregate_type, aggregate_id, payload, created_by)
          VALUES ('EnrolmentConfirmed', 'enrolment', ${c.id},
            ${sql.json({ enrolmentId: c.id as string, personId: c.person_id as string, classId: c.class_id as string, language: c.language as string })},
            ${viewer.id})`;
        await writeAudit({
          userId: viewer.id,
          action: "update",
          entity: "enrolment",
          entityId: c.id as string,
          before: { status: "waiting_payment" },
          after: { status: "confirmed", payment_id: paid.payment.paymentId },
        });
      }
      await closeFollowUp(q.id);
      await autoWonForEnrolment(ids[0]);
      // Held until the change is saved; covers everyone on the order.
      await emailConfirmedSeat(ids[0]);
    });
  } catch (e) {
    // Said to staff, who have the money in the bank.
    if ((e as { message?: string }).message?.includes("no_seats"))
      return no(
        "The class is full, so this wasn't marked paid. Add seats to the class and press Mark paid again, or refund and offer another date.",
      );
    return holdFailure(e);
  }
  return { ok: true };
}
