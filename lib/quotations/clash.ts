// HRDC and company-paid quotations are two flows. Nothing stopped the same
// company getting one on each side for the same class, or a deal opened on the
// wrong side being typed all over again (Shawn, 30 Dec 2026).
import { writeAudit } from "../audit.ts";
import {
  canWriteDealIn,
  permissionFor,
  type Viewer,
} from "../auth/permissions.ts";
import { updateDeal } from "../deals/detail-service.ts";
import { fillHrdcValue } from "../deals/hrdc-value.ts";
import { sideLock } from "../deals/side-lock.ts";
import { isUuid } from "../people/service.ts";
import { db, withTransaction } from "../sql.ts";
import { splitAddress } from "./paste.ts";
import { offerText, type Offer } from "./offer.ts";

export { offerText, type Offer };

// "Abc (M) Sdn. Bhd." and "ABC(M) SDNBHD" are one company; "Abc Berhad" is another.
export const companyKey = (name: string) =>
  name
    .toLowerCase()
    .replace(/\bsendirian\b/g, "sdn")
    .replace(/\bberhad\b/g, "bhd")
    .replace(/[^\p{L}\p{N}]+/gu, "");

// SSM numbers, old (123456-X), new (12 digits) or both in one box.
const ssmKeys = (ssm: string | null | undefined) =>
  (ssm?.match(/\d{12}|\d{3,8}\s*-?\s*[a-z](?![a-z])/gi) ?? []).map((n) =>
    n.replace(/[\s-]/g, "").toUpperCase(),
  );

// Every live offer to a company: HRDC deals (with or without their quotation
// yet) and company quotations.
export async function companyOffers(): Promise<Offer[]> {
  const found = await db()`
    SELECT d.id AS deal_id, 'HRDC' AS side, co.legal_name AS company,
           d.class_id, d.course_id, d.hrdc_quote_number AS number,
           co.registration_no
    FROM deal d JOIN company co ON co.id = d.company_id
    WHERE d.pipeline = 'corporate' AND d.deleted_at IS NULL AND d.stage <> 'lost'
    UNION ALL
    SELECT q.deal_id, 'non-HRDC', q.billing->>'companyName', q.class_id,
           c.course_id, coalesce(q.sent_number, q.bukku_quote_number),
           q.billing->>'registrationNo'
    FROM company_quotation q
    JOIN class c ON c.id = q.class_id
    JOIN deal d ON d.id = q.deal_id
    WHERE q.status <> 'void' AND d.deleted_at IS NULL AND d.stage <> 'lost'`;
  return found.map((r) => ({
    dealId: r.deal_id as string,
    side: r.side as Offer["side"],
    company: (r.company as string | null) ?? "",
    classId: r.class_id as string | null,
    courseId: r.course_id as string | null,
    number: r.number as string | null,
    registrationNo: r.registration_no as string | null,
  }));
}

// The same company (by name or SSM number) for the same class, on either side.
// A deal with no class
// yet counts when its course is the same.
export function clashes(
  offers: Offer[],
  of: {
    company: string;
    registrationNo?: string | null;
    classId: string | null;
    courseId: string | null;
    dealId?: string;
  },
): Offer[] {
  const key = companyKey(of.company);
  const ssm = ssmKeys(of.registrationNo);
  if (!key && !ssm.length) return [];
  return offers.filter(
    (o) =>
      o.dealId !== of.dealId &&
      ((key !== "" && companyKey(o.company) === key) ||
        ssmKeys(o.registrationNo).some((n) => ssm.includes(n))) &&
      (o.classId && of.classId
        ? o.classId === of.classId
        : o.courseId !== null && o.courseId === of.courseId),
  );
}

export async function classClashes(
  company: string,
  classCode: string,
  registrationNo?: string,
) {
  const [cls] = await db()`
    SELECT id, course_id FROM class WHERE code = ${classCode}`;
  if (!cls) return [];
  return clashes(await companyOffers(), {
    company,
    registrationNo,
    classId: cls.id as string,
    courseId: cls.course_id as string,
  });
}

// ---- A deal made on the wrong side -----------------------------------------

async function dealRow(id: string) {
  if (!isUuid(id)) return null;
  const [d] = await db()`
    SELECT d.id, d.pipeline, d.stage, d.version, d.person_id, d.class_id,
           d.course_id, d.headcount, d.hrdc_quote_id, d.hrdc_document_key,
           co.legal_name, co.registration_no, co.billing_address,
           co.billing_email, p.full_name, p.email, p.phone_e164,
           c.code AS class_code,
           q.id AS quotation_id, q.status AS quotation_status,
           q.bukku_quote_number, q.sent_number
    FROM deal d
    LEFT JOIN company co ON co.id = d.company_id
    LEFT JOIN class c ON c.id = d.class_id
    JOIN person p ON p.id = d.person_id
    LEFT JOIN LATERAL (
      SELECT * FROM company_quotation x
      WHERE x.deal_id = d.id AND x.status <> 'void'
      ORDER BY x.created_at DESC LIMIT 1) q ON true
    WHERE d.id = ${id} AND d.deleted_at IS NULL`;
  return d ?? null;
}

// Why this deal can't change sides by itself.
async function blocked(d: Record<string, unknown>): Promise<string | null> {
  if (d.stage === "won" || d.stage === "lost") return "This deal is closed.";
  const why = await sideLock(d.id as string);
  if (why) return why;
  if (d.pipeline === "corporate" && d.stage !== "new")
    return "Move the deal back to New first.";
  return null;
}

export type DealSides = {
  side: Offer["side"] | null;
  clashes: Offer[];
  blocked: string | null;
  canMove: boolean;
};

// What the deal page says about the other side.
export async function dealSides(
  dealId: string,
  viewer: Viewer,
): Promise<DealSides | null> {
  if (!permissionFor(viewer, "deal", "read").allowed) return null;
  const d = await dealRow(dealId);
  if (!d) return null;
  const side =
    d.pipeline === "corporate" ? "HRDC" : d.quotation_id ? "non-HRDC" : null;
  if (!side) return null;
  return {
    side,
    clashes: d.legal_name
      ? clashes(await companyOffers(), {
          company: d.legal_name as string,
          registrationNo: d.registration_no as string | null,
          classId: d.class_id as string | null,
          courseId: d.course_id as string | null,
          dealId,
        })
      : [],
    blocked: await blocked(d),
    canMove: canWriteDealIn(viewer, "individual"),
  };
}

export async function moveSide(
  dealId: string,
  viewer: Viewer,
): Promise<{ ok: true; to: Offer["side"] } | { ok: false; message: string }> {
  const no = (message: string) => ({ ok: false as const, message });
  if (!canWriteDealIn(viewer, "individual"))
    return no("Your role can't move deals.");
  const d = await dealRow(dealId);
  if (!d) return no("Deal not found.");
  const why = await blocked(d);
  if (why) return no(why);
  const toHrdc = d.pipeline !== "corporate";
  if (toHrdc && !d.quotation_id) return no("Change the funding type instead.");
  return withTransaction(async () => {
    const moved = await updateDeal(
      dealId,
      // No amount carried over: the two sides price differently. HRDC fills
      // its own fee back in.
      { fundingType: toHrdc ? "hrdc" : "company", amountMyr: null },
      d.version as number,
      viewer,
    );
    if (moved.kind !== "ok")
      return no("Couldn't move it. Reload the page and try again.");
    if (toHrdc) {
      await db()`
        UPDATE company_quotation
        SET status = 'void', version = version + 1, updated_at = now()
        WHERE deal_id = ${dealId} AND status <> 'void'`;
      await fillHrdcValue(dealId, viewer.id);
      await writeAudit({
        userId: viewer.id,
        action: "update",
        entity: "deal",
        entityId: dealId,
        before: { quotation: "company_quotation" },
        after: { quotation: "void", movedTo: "HRDC" },
      });
    }
    return {
      ok: true as const,
      to: (toHrdc ? "HRDC" : "non-HRDC") as Offer["side"],
    };
  });
}

// The New quotation form, filled from a deal moved off the HRDC side.
export async function quotationStart(dealId: string, viewer: Viewer) {
  if (!canWriteDealIn(viewer, "individual")) return null;
  const d = await dealRow(dealId);
  if (!d || d.pipeline !== "individual" || d.quotation_id) return null;
  const email = (d.email as string | null) ?? "";
  const address = splitAddress((d.billing_address as string | null) ?? "");
  const values: Record<string, string> = {
    companyName: (d.legal_name as string | null) ?? "",
    registrationNo: (d.registration_no as string | null) ?? "",
    ...address,
    billingEmail: (d.billing_email as string | null) ?? "",
    contactName: (d.full_name as string | null) ?? "",
    contactEmail: email,
    contactPhone: (d.phone_e164 as string | null) ?? "",
    pax: d.headcount ? String(d.headcount) : "",
  };
  return {
    values,
    classCode: (d.class_code as string | null) ?? null,
  };
}

// Saving the quotation should land on the moved deal, not open a second one:
// the request reuses the person's open deal for the same course.
export async function pointAtCourse(
  dealId: string,
  classCode: string,
  email: string,
) {
  if (!isUuid(dealId)) return;
  await db()`
    UPDATE deal d SET course_id = c.course_id
    FROM class c, person p
    WHERE d.id = ${dealId} AND c.code = ${classCode} AND p.id = d.person_id
      AND lower(p.email) = lower(${email.trim()})
      AND d.pipeline = 'individual' AND d.stage NOT IN ('won', 'lost')
      AND d.class_id IS NULL AND d.course_id IS DISTINCT FROM c.course_id
      AND NOT EXISTS (SELECT 1 FROM company_quotation q WHERE q.deal_id = d.id)`;
}
