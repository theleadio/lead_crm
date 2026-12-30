import { resolveSource } from "../attribution/source.ts";
import { writeAudit } from "../audit.ts";
import { raiseEvent } from "../events/raise.ts";
import { normalizeEmail } from "../format/email.ts";
import { normalizePhoneE164 } from "../format/phone.ts";
import { holdRequest } from "../deals/hrdc-request.ts";
import { fillHrdcValue } from "../deals/hrdc-value.ts";
import { parseWorkshopForm } from "../import/ghl-forms.ts";
import {
  AlreadyRegisteredError,
  oneSignUpOnly,
  typedPhoneNote,
} from "./one-session.ts";
import { findDuplicate } from "../people/dedupe.ts";
import { raiseDuplicateTask } from "../people/duplicate-review.ts";
import { dedupeCandidates, normaliseCompanyName } from "../people/service.ts";
import { db, withTransaction } from "../sql.ts";
import type { LeadInput } from "../validation/public.ts";

// Spec §8.2 server behaviour, steps 2-7 (steps 1 and 8 are the route's).
// One transaction: either the person, touchpoint, consent, deal and the
// LeadCaptured row all exist, or none of them do.

export type LeadResult = { personId: string; dealId: string | null };
export type LeadContext = {
  // No ip: audit_log is append-only, so a public write must not put the
  // visitor's address there (PDPA; guard.ts keeps it out of the rate-limit
  // table too).
  // Already cleaned by cleanUrl(); chosen by the route from body and headers.
  landingUrl: string | null;
  referrer: string | null;
};

// O14 fallback (decision calendar, 16 Oct): keep only the path and utm_*,
// gclid, fbclid; drop other query parameters, credentials and the fragment.
// Anything that is not http(s) is dropped. O61 (29 Oct) adds gbraid, wbraid,
// li_fat_id and ttclid.
export function cleanUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    u.username = "";
    u.password = "";
    u.hash = "";
    for (const k of [...u.searchParams.keys()])
      if (
        !/^(utm_[a-z_]+|gclid|fbclid|gbraid|wbraid|li_fat_id|ttclid)$/.test(k)
      )
        u.searchParams.delete(k);
    return u.toString().slice(0, 500);
  } catch {
    return null;
  }
}

// Prefix of touchpoint.external_ref on the synthetic first touch made from a
// first-touch cookie. Contains a space, which no idempotencyKey may.
export const COOKIE_TOUCH_REF = "cookie first touch of";

const isUniqueViolation = (err: unknown, constraint?: string) =>
  typeof err === "object" &&
  err !== null &&
  (err as { code?: string }).code === "23505" &&
  (!constraint ||
    (err as { constraint_name?: string }).constraint_name === constraint);

// Every tag or click id the first-touch cookie can carry. A first visit that
// has any of them is believed, and it counts as a different visit when any of
// them differs from this submission's (a fbclid- or gclid-only visit, or a
// second ad in the same campaign, must not be dropped).
const FIRST_TOUCH_TAGS = [
  "utmSource",
  "utmMedium",
  "utmCampaign",
  "utmContent",
  "utmTerm",
  "utmId",
  "utmAdId",
  "gclid",
  "fbclid",
] as const;

// A repeat idempotencyKey (§4, §8.2 step 8) finds the first call's touchpoint
// (migration 009, O31) and answers with the same ids. The deal is the one the
// call created (deal.source_touchpoint_id) or, when it attached to an
// existing open deal, the one named in that call's LeadCaptured row.
export async function findReplay(key: string): Promise<LeadResult | null> {
  const sql = db();
  const [t] = await sql`
    SELECT id, person_id, occurred_at FROM touchpoint
    WHERE channel = 'web_form' AND external_ref = ${key}`;
  if (!t) return null;
  const [d] = await sql`
    SELECT id FROM deal WHERE source_touchpoint_id = ${t.id}`;
  if (d) return { personId: t.person_id, dealId: d.id };
  const [e] = await sql`
    SELECT payload->>'dealId' AS deal_id FROM event_outbox
    WHERE type = 'LeadCaptured' AND aggregate_id = ${t.person_id}
      AND payload->>'touchpointId' = ${t.id}
    LIMIT 1`;
  // A workshop sign-up has neither a deal nor a LeadCaptured row: the touchpoint
  // alone says the first call finished.
  return { personId: t.person_id, dealId: e?.deal_id ?? null };
}

const isReplayRace = (err: unknown) =>
  isUniqueViolation(err, "touchpoint_external_ref_uq");

export async function captureLead(
  input: LeadInput,
  ctx: LeadContext,
  // Company quotations: an open deal that has no course yet (from an ad or
  // WhatsApp) is this sale, not a second one (Shawn, 30 Dec 2026).
  opts: { adoptNoCourse?: boolean } = {},
): Promise<LeadResult & { replayed: boolean }> {
  for (let attempt = 0; ; attempt++) {
    try {
      return { ...(await insertLead(input, ctx, opts)), replayed: false };
    } catch (err) {
      // Two calls with one idempotencyKey at once: the loser's transaction is
      // rolled back whole; answer with the winner's result.
      if (input.idempotencyKey && isReplayRace(err)) {
        const replay = await findReplay(input.idempotencyKey);
        if (replay) return { ...replay, replayed: true };
      }
      // Two calls with the same new email/phone at once: the loser retries
      // once and finds the winner's person.
      if (attempt === 0 && isUniqueViolation(err) && !isReplayRace(err))
        continue;
      throw err;
    }
  }
}

async function insertLead(
  input: LeadInput,
  ctx: LeadContext,
  opts: { adoptNoCourse?: boolean },
): Promise<LeadResult> {
  const emailNorm = input.email ? normalizeEmail(input.email) : null;
  const phoneE164 = input.phone ? normalizePhoneE164(input.phone) : null;
  const a = input.attribution;
  // A sign-up for a free workshop (form named like "LEAD - <title> - 12 Nov
  // 2026") is interest, not a sales opportunity: the person, touchpoint and
  // consent are recorded, but no deal opens and no LeadCaptured fires, or
  // every registrant (150-300 a masterclass) would start the "New lead"
  // automation. A person who goes further (enquiry, call, payment) gets a deal
  // then.
  const workshop = input.formName
    ? parseWorkshopForm(input.formName) !== null
    : false;
  const wantDeal = input.createDeal && !workshop;
  // Believed for workshop forms only, and only if in the last 90 days: a relay
  // (n8n) sends it, and it must not move a deal's clock.
  const at = input.submittedAt ? new Date(input.submittedAt) : null;
  const submittedAt =
    workshop &&
    at &&
    at.getTime() <= Date.now() &&
    at.getTime() >= Date.now() - 90 * 86_400_000
      ? at
      : null;

  return withTransaction(async () => {
    const sql = db();

    // One sign-up per phone number for some events. Matched in one form
    // (+60...), so 012-, 6012- and +60 12- are the same. The lock makes two
    // sign-ups sent at the same moment queue up.
    const onePhone =
      input.formName && oneSignUpOnly(input.formName) ? phoneE164 : null;
    if (onePhone) {
      await sql`SELECT pg_advisory_xact_lock(hashtext(${`${input.formName} ${onePhone}`}))`;
      const [seen] = await sql`
        SELECT 1 FROM touchpoint t JOIN person p ON p.id = t.person_id
        WHERE t.channel = 'web_form' AND t.form_name = ${input.formName}
          AND (p.phone_e164 = ${onePhone} OR p.whatsapp_e164 = ${onePhone}
               OR position(${typedPhoneNote(onePhone)} in p.notes) > 0)
        LIMIT 1`;
      if (seen) throw new AlreadyRegisteredError();
    }

    // 3. Find by email_norm / phone_e164 (§12.2 hard match) or create. A soft
    // match still creates, flagged for review. Same code as the CRM's create.
    const candidate = {
      fullName: input.fullName,
      emailNorm,
      phoneE164,
      companyNorm: await normaliseCompanyName(input.companyName),
    };
    const dup = findDuplicate(
      candidate,
      await dedupeCandidates(candidate, null),
    );
    let personId: string;
    if (dup.kind === "hard") {
      personId = dup.match.id;
    } else {
      // §4: an unnormalisable phone is kept and flagged, never dropped.
      const reason =
        input.phone && !phoneE164
          ? "phone_unnormalised"
          : dup.kind === "soft"
            ? `possible_duplicate_${dup.on}`
            : null;
      const [p] = await sql`
        INSERT INTO person (full_name, email, phone, phone_e164,
                            whatsapp_e164, preferred_language, job_title,
                            needs_review, needs_review_reason)
        VALUES (${input.fullName}, ${input.email}, ${input.phone},
                ${phoneE164}, ${phoneE164}, ${input.preferredLanguage},
                ${input.jobTitle}, ${reason !== null}, ${reason})
        RETURNING id`;
      personId = p.id;
      // §12.2 rule 3 / §7.1: same as createPerson. A soft match also records
      // WHO the new person may duplicate, so §9.2 and §9.3 have a pair to open.
      if (dup.kind === "soft")
        await raiseDuplicateTask(
          personId,
          { id: dup.match.id, fullName: dup.match.fullName },
          null,
        );
      await writeAudit({
        userId: null,
        action: "create",
        entity: "person",
        entityId: personId,
        before: null,
        after: { source: "public_form", formName: input.formName },
      });
    }

    // 3a. Company: only ever links to an existing one (migration 003).
    if (input.companyName)
      await sql`SELECT link_company_from_form(${personId}, ${input.companyName})`;

    // 4. Touchpoint. The first one a person ever has is their first touch; if
    // the browser's first-touch cookie says they arrived earlier through
    // something else, that becomes the first touch and this one is a later one.
    const [{ n: priorTouches }] = await sql`
      SELECT count(*)::int AS n FROM touchpoint WHERE person_id = ${personId}`;
    const ft = a?.firstTouch;
    const ftAt = ft?.occurredAt ? new Date(ft.occurredAt) : null;
    const ftTime =
      ftAt &&
      ftAt.getTime() <= Date.now() + 60_000 &&
      ftAt.getTime() >= Date.now() - 400 * 86_400_000
        ? ftAt
        : null;
    // Only believed with a usable time: without one the earlier visit cannot be
    // placed before this submission, so this submission stays the first touch.
    const cookieFirst =
      priorTouches === 0 &&
      ftTime !== null &&
      !!ft &&
      FIRST_TOUCH_TAGS.some((k) => !!ft[k]) &&
      FIRST_TOUCH_TAGS.some((k) => (ft[k] ?? null) !== (a?.[k] ?? null));

    const [tp] = await sql`
      INSERT INTO touchpoint (person_id, channel, utm_source, utm_medium,
                              utm_campaign, utm_content, utm_term, gclid, fbclid,
                              gbraid, wbraid, li_fat_id, ttclid,
                              utm_campaign_id, utm_ad_id,
                              landing_url, referrer, form_name, is_first_touch,
                              external_ref, occurred_at)
      VALUES (${personId}, 'web_form', ${resolveSource(a ?? {})},
              ${a?.utmMedium ?? null}, ${a?.utmCampaign ?? null},
              ${a?.utmContent ?? null}, ${a?.utmTerm ?? null},
              ${a?.gclid ?? null}, ${a?.fbclid ?? null},
              ${a?.gbraid ?? null}, ${a?.wbraid ?? null},
              ${a?.liFatId ?? null}, ${a?.ttclid ?? null},
              ${a?.utmId ?? null}, ${a?.utmAdId ?? null}, ${ctx.landingUrl},
              ${ctx.referrer}, ${input.formName},
              ${priorTouches === 0 && !cookieFirst}, ${input.idempotencyKey},
              coalesce(${submittedAt}::timestamptz, now()))
      RETURNING id`;
    let firstId: string | null = priorTouches === 0 ? tp.id : null;
    if (cookieFirst) {
      // Never later than the submission's own touch (LEAST with the database
      // clock, which the form touch's default also uses). external_ref marks it
      // as the cookie's visit, not a submission: phoneLimited skips it. A
      // client key cannot start with this text (no spaces allowed in a key).
      const [f] = await sql`
        INSERT INTO touchpoint (person_id, channel, occurred_at, utm_source,
                                utm_medium, utm_campaign, utm_content, utm_term,
                                utm_campaign_id, utm_ad_id, gclid, fbclid,
                                landing_url, referrer, is_first_touch,
                                external_ref)
        VALUES (${personId}, 'web_form', LEAST(${ftTime}::timestamptz, now()),
                ${resolveSource(ft ?? {})}, ${ft?.utmMedium ?? null},
                ${ft?.utmCampaign ?? null}, ${ft?.utmContent ?? null},
                ${ft?.utmTerm ?? null}, ${ft?.utmId ?? null},
                ${ft?.utmAdId ?? null}, ${ft?.gclid ?? null},
                ${ft?.fbclid ?? null}, ${cleanUrl(ft?.landingUrl)},
                ${cleanUrl(ft?.referrer)}, true,
                ${`${COOKIE_TOUCH_REF} ${tp.id}`})
        RETURNING id`;
      firstId = f.id;
    }
    // §12.9: a form is a touchpoint, so it counts as activity.
    await sql`
      UPDATE person
      SET last_activity_at = now(),
          first_touchpoint_id = coalesce(first_touchpoint_id, ${firstId})
      WHERE id = ${personId}`;

    // The visitor's message has no column of its own (O41): it is appended to
    // the person's notes, never overwriting what staff wrote.
    const note = [input.message, onePhone && typedPhoneNote(onePhone)]
      .filter(Boolean)
      .join("\n");
    if (note)
      await sql`
        UPDATE person
        SET notes = left(coalesce(notes || E'\n', '') ||
              ${`[Web form ${input.formName ?? ""}] ${note}`}, 10000)
        WHERE id = ${personId}`;

    // 5. Consent. A ticked box grants email and WhatsApp marketing (the form's
    // wording, §10.3). An unticked box records nothing: it is the default, not
    // a withdrawal, and "no consent row" already means "no consent" (§14).
    // A purpose whose latest row is a WITHDRAWAL is never granted again from
    // the public form (PDPA; O45: needs a double opt-in decision). Nothing is
    // recorded for it, but the lead itself is still captured.
    if (input.consentMarketing) {
      for (const purpose of ["marketing_email", "marketing_whatsapp"]) {
        const [latest] = await sql`
          SELECT is_granted FROM consent
          WHERE person_id = ${personId} AND purpose = ${purpose}
          ORDER BY recorded_at DESC, created_at DESC LIMIT 1`;
        if (latest) continue; // granted already, or withdrawn (O45)
        await sql`
          INSERT INTO consent (person_id, purpose, is_granted, source)
          VALUES (${personId}, ${purpose}, true, 'web_form')`;
        await raiseEvent(
          "ConsentChanged",
          personId,
          { personId, purpose, isGranted: true },
          null,
        );
      }
    }

    // 6. (createDeal false: none; the person and touchpoint stand alone.)
    // Deal in `new`, unless this person already has an open one for the
    // same course. Class code wins over course interest; unknown codes, and
    // classes the public schedule does not show (private, draft, cancelled,
    // completed), are ignored: the lead is still worth capturing.
    const [cls] =
      wantDeal && input.classCode
        ? await sql`
          SELECT id, course_id FROM class
          WHERE lower(code) = lower(${input.classCode})
            AND is_public AND status IN ('open', 'few_seats', 'full')`
        : [];
    const [crs] =
      !cls && input.courseInterest
        ? await sql`
            SELECT id FROM course WHERE lower(code) = lower(${input.courseInterest})`
        : [];
    const courseId: string | null = cls?.course_id ?? crs?.id ?? null;
    // Every HRDC request goes on the HRDC board, in New: a company's form and
    // one person's seat alike (22 Dec 2026). It may still lack the company
    // (staff link it from "From form"). The person's company is used only
    // when the form linked exactly one.
    const pipeline = input.hrdcIntended ? "corporate" : "individual";
    const companies =
      wantDeal && pipeline === "corporate"
        ? await sql`
            SELECT company_id FROM company_membership
            WHERE person_id = ${personId} AND end_date IS NULL`
        : [];
    const companyId: string | null =
      companies.length === 1 ? (companies[0].company_id as string) : null;
    const fundingType = input.hrdcIntended ? "hrdc" : null;

    // Two submissions at once for one person must not both miss each other's
    // new deal. They cannot: step 4's UPDATE of the person row holds its lock
    // until commit, so the second waits there and then sees the first's deal.
    // (tests/public-api-db.test.ts fails if that UPDATE is removed.) If that
    // UPDATE ever moves after this lookup, lock the row here with FOR UPDATE.
    const [open] = wantDeal
      ? await sql`
      SELECT id FROM deal
      WHERE person_id = ${personId} AND deleted_at IS NULL
        AND stage NOT IN ('won', 'lost')
        AND pipeline = ${pipeline}
        -- Past its quotation, an HRDC deal is a grant already under way: a new
        -- request is a new deal, or it would be buried there.
        AND (pipeline <> 'corporate' OR stage IN ('new', 'quotation_sent'))
        AND (course_id IS NOT DISTINCT FROM ${courseId}::uuid
             OR (${opts.adoptNoCourse === true} AND course_id IS NULL
                 AND class_id IS NULL))
      -- The same course first; only then one with none.
      ORDER BY (course_id IS NOT DISTINCT FROM ${courseId}::uuid) DESC,
               created_at DESC LIMIT 1`
      : [];
    let dealId: string | null = null;
    if (!wantDeal) {
      // no deal
    } else if (open) {
      dealId = open.id;
      // A repeat request fills what the deal still lacks; what sales (or an
      // earlier request) set stays.
      const [filled] = await sql`
        UPDATE deal d SET
          class_id = coalesce(d.class_id, ${cls?.id ?? null}::uuid),
          course_id = coalesce(d.course_id, ${courseId}::uuid),
          funding_type = coalesce(d.funding_type, ${fundingType}),
          headcount = coalesce(d.headcount, ${input.headcount}::int),
          company_id = coalesce(d.company_id, ${companyId}::uuid),
          updated_at = now()
        FROM deal o
        WHERE d.id = ${dealId} AND o.id = d.id
          AND ((o.class_id IS NULL AND ${cls?.id ?? null}::uuid IS NOT NULL)
            OR (o.course_id IS NULL AND ${courseId}::uuid IS NOT NULL)
            OR (o.funding_type IS NULL AND ${fundingType}::text IS NOT NULL)
            OR (o.headcount IS NULL AND ${input.headcount}::int IS NOT NULL)
            OR (o.company_id IS NULL AND ${companyId}::uuid IS NOT NULL))
        RETURNING json_build_object('class_id', o.class_id,
                    'course_id', o.course_id,
                    'funding_type', o.funding_type, 'headcount', o.headcount,
                    'company_id', o.company_id) AS before,
                  json_build_object('class_id', d.class_id,
                    'course_id', d.course_id,
                    'funding_type', d.funding_type, 'headcount', d.headcount,
                    'company_id', d.company_id) AS after`;
      if (filled)
        await writeAudit({
          userId: null,
          action: "update",
          entity: "deal",
          entityId: dealId,
          before: filled.before,
          after: { source: "public_form", ...filled.after },
        });
    } else {
      const [d] = await sql`
        INSERT INTO deal (pipeline, stage, person_id, company_id, course_id,
                          class_id, headcount, funding_type, source_touchpoint_id)
        VALUES (${pipeline}, 'new', ${personId}, ${companyId}, ${courseId},
                ${cls?.id ?? null}, ${input.headcount}, ${fundingType}, ${tp.id})
        RETURNING id`;
      dealId = d.id;
      await writeAudit({
        userId: null,
        action: "create",
        entity: "deal",
        entityId: dealId,
        before: null,
        after: { source: "public_form", pipeline, stage: "new" },
      });
    }

    if (dealId && input.hrdcIntended) {
      await fillHrdcValue(dealId, null);
      await holdRequest(dealId, input);
    }

    // 7. LeadCaptured, in this transaction (§11.1). Not for a workshop sign-up.
    if (workshop) return { personId, dealId };
    await raiseEvent(
      "LeadCaptured",
      personId,
      { personId, dealId, formName: input.formName ?? "", touchpointId: tp.id },
      null,
    );
    return { personId, dealId };
  });
}
