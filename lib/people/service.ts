import type postgres from "postgres";
import {
  masksContactDetails,
  permissionFor,
  type Viewer,
} from "../auth/permissions.ts";
import { writeAudit } from "../audit.ts";
import { normalizeEmail } from "../format/email.ts";
import { maskEmail, maskPhone } from "../format/mask.ts";
import { normalizePhoneE164 } from "../format/phone.ts";
import { db, withTransaction } from "../sql.ts";
import type { PersonInput } from "../validation/person.ts";
import { raiseDuplicateTask } from "./duplicate-review.ts";
import { findDuplicate, normaliseName, SOFT_REASON_TEXT } from "./dedupe.ts";
import { stageSql } from "./lifecycle.ts";
import { likeEscape, parsePersonQuery } from "./search.ts";
import type {
  ListResponse,
  OwnerOption,
  PeopleFilters,
  PeopleListQuery,
  PersonListItem,
  TagOption,
} from "./types.ts";

// Service layer (spec §3): the only code that touches the database for
// people. Screens → API routes → these functions.

export const isUuid = (s: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

// Asia/Kuala_Lumpur is UTC+8 with no DST.
const klStartOfDay = (d: string) => new Date(`${d}T00:00:00+08:00`);
const klEndOfDay = (d: string) => new Date(`${d}T23:59:59.999+08:00`);

type Fragment = postgres.PendingQuery<postgres.Row[]>;
const and = (sql: postgres.Sql, parts: Fragment[]) =>
  parts.reduce((acc, part) => sql`${acc} AND ${part}`);

// Spec §6 (v1.2): a part-timer sees people they own, or who have an
// enquiry or task assigned to them — enforced in the WHERE clause, so there
// is no path to page through everyone. Expects person aliased as `p`.
export function visibleSql(sql: postgres.Sql, viewer: Viewer): Fragment {
  const { assignedOnly } = permissionFor(viewer, "person", "read");
  const base = sql`p.deleted_at IS NULL AND p.merged_into_id IS NULL`;
  if (!assignedOnly) return base;
  return sql`${base} AND (
    p.owner_user_id = ${viewer.id}
    OR EXISTS (SELECT 1 FROM enquiry e WHERE e.person_id = p.id AND e.assigned_user_id = ${viewer.id})
    OR EXISTS (SELECT 1 FROM task k WHERE k.person_id = p.id AND k.assigned_user_id = ${viewer.id})
  )`;
}

// Spec §7 sort=, mapped to fixed fragments. Ties break on id so paging is
// stable; no sort keeps today's newest-first order.
function orderSql(sql: postgres.Sql, sort: PeopleFilters["sort"]) {
  const desc = sort?.startsWith("-");
  const dir = desc ? sql`DESC` : sql`ASC`;
  switch (sort?.replace("-", "")) {
    case "name":
      return sql`lower(p.full_name) ${dir}, p.id`;
    case "created":
      return sql`p.created_at ${dir}, p.id`;
    case "lastActivity":
      return sql`p.last_activity_at ${dir} NULLS LAST, p.id`;
    case "language":
      return sql`p.preferred_language ${dir} NULLS LAST, lower(p.full_name), p.id`;
    case "stage":
      return sql`(${stageSql(sql)}) ${dir}, lower(p.full_name), p.id`;
    case "owner":
      return sql`lower(u.full_name) ${dir} NULLS LAST, lower(p.full_name), p.id`;
    case "tags":
      // How many tags they have, then the first tag's name.
      return sql`(SELECT count(*) FROM person_tag pt WHERE pt.person_id = p.id) ${dir}, lower(p.full_name), p.id`;
    default:
      return sql`p.created_at DESC, p.id`;
  }
}

function whereSql(sql: postgres.Sql, viewer: Viewer, f: PeopleFilters) {
  const parts: Fragment[] = [visibleSql(sql, viewer)];

  const q = f.q ? parsePersonQuery(f.q) : null;
  if (q) {
    const like = `%${likeEscape(q.text)}%`;
    parts.push(sql`(
      p.full_name ILIKE ${like}
      OR p.email_norm LIKE ${like.toLowerCase()}
      ${q.phoneE164 ? sql`OR p.phone_e164 = ${q.phoneE164}` : sql``}
      ${q.digits ? sql`OR regexp_replace(coalesce(p.phone_e164, '') || ' ' || coalesce(p.phone, ''), '\\D', '', 'g') LIKE ${`%${q.digits}%`}` : sql``}
    )`);
  }
  if (f.stage) parts.push(sql`(${stageSql(sql)}) = ${f.stage}`);
  if (f.language) parts.push(sql`p.preferred_language = ${f.language}`);
  if (f.needsReview !== undefined)
    parts.push(sql`p.needs_review = ${f.needsReview}`);
  if (f.owner === "unassigned") parts.push(sql`p.owner_user_id IS NULL`);
  else if (f.owner)
    parts.push(
      isUuid(f.owner) ? sql`p.owner_user_id = ${f.owner}` : sql`false`,
    );
  if (f.tags?.length) {
    const ids = f.tags.filter(isUuid);
    parts.push(
      ids.length
        ? sql`EXISTS (SELECT 1 FROM person_tag pt WHERE pt.person_id = p.id AND pt.tag_id IN ${sql(ids)})`
        : sql`false`,
    );
  }
  if (f.hasOpenDeal !== undefined) {
    const open = sql`EXISTS (SELECT 1 FROM deal d WHERE d.person_id = p.id
      AND d.deleted_at IS NULL AND d.stage NOT IN ('won', 'lost'))`;
    parts.push(f.hasOpenDeal ? open : sql`NOT ${open}`);
  }
  if (f.createdFrom)
    parts.push(sql`p.created_at >= ${klStartOfDay(f.createdFrom)}`);
  if (f.createdTo) parts.push(sql`p.created_at <= ${klEndOfDay(f.createdTo)}`);

  return and(sql, parts);
}

type ListRow = {
  id: string;
  full_name: string;
  preferred_name: string | null;
  email: string | null;
  phone: string | null;
  phone_e164: string | null;
  preferred_language: "en" | "zh";
  needs_review: boolean;
  needs_review_reason: string | null;
  last_activity_at: Date | null;
  created_at: Date;
  owner_id: string | null;
  owner_name: string | null;
  stage: "lead" | "student";
  tags: string[];
};

function selectList(sql: postgres.Sql) {
  return sql`
    SELECT p.id, p.full_name, p.preferred_name, p.email, p.phone, p.phone_e164,
           p.preferred_language, p.needs_review, p.needs_review_reason, p.last_activity_at, p.created_at,
           u.id AS owner_id, u.full_name AS owner_name,
           ${stageSql(sql)} AS stage,
           COALESCE((SELECT array_agg(t.name ORDER BY t.name)
                     FROM person_tag pt JOIN tag t ON t.id = pt.tag_id
                     WHERE pt.person_id = p.id), '{}') AS tags
    FROM person p LEFT JOIN app_user u ON u.id = p.owner_user_id`;
}

// person.needs_review_reason (migration 002) holds a code; show it as text.
const REVIEW_TEXT: Record<string, string> = {
  phone_unnormalised: "Phone number could not be normalised",
  possible_duplicate_company: SOFT_REASON_TEXT.company,
  possible_duplicate_email: SOFT_REASON_TEXT.email,
  possible_duplicate_phone: SOFT_REASON_TEXT.phone,
  no_name: "No name was given",
};
export function reviewReason(r: {
  needs_review_reason: string | null;
}): string | null {
  return r.needs_review_reason
    ? (REVIEW_TEXT[r.needs_review_reason] ?? r.needs_review_reason)
    : null;
}

// Spec §7: lists never return more than they must. Spec §6 footnote ¹:
// marketing gets masked strings — real values never leave the server.
function toListItem(r: ListRow, viewer: Viewer): PersonListItem {
  const masked = masksContactDetails(viewer.role);
  return {
    id: r.id,
    fullName: r.full_name,
    preferredName: r.preferred_name,
    email: masked ? maskEmail(r.email) : r.email,
    phone: masked ? maskPhone(r.phone_e164 ?? r.phone) : r.phone,
    phoneE164: masked ? null : r.phone_e164,
    preferredLanguage: r.preferred_language,
    stage: r.stage,
    owner: r.owner_id ? { id: r.owner_id, fullName: r.owner_name ?? "" } : null,
    lastActivityAt: r.last_activity_at?.toISOString() ?? null,
    tags: r.tags,
    needsReview: r.needs_review,
    needsReviewReason: reviewReason(r),
    createdAt: r.created_at.toISOString(),
  };
}

export async function listPeople(
  query: PeopleListQuery,
  viewer: Viewer,
): Promise<ListResponse<PersonListItem>> {
  const sql = db();
  const [{ total }] = await sql`
    SELECT count(*)::int AS total FROM person p
    WHERE ${whereSql(sql, viewer, query)}`;
  const rows = await sql<ListRow[]>`
    ${selectList(sql)}
    WHERE ${whereSql(sql, viewer, query)}
    ORDER BY ${orderSql(sql, query.sort)}
    LIMIT ${query.limit} OFFSET ${(query.page - 1) * query.limit}`;
  return {
    data: rows.map((r) => toListItem(r, viewer)),
    page: { total, page: query.page, limit: query.limit },
  };
}

// Export CSV (spec §7.1): every matching row, not just the page. Audit-logged.
export async function exportPeople(
  filters: PeopleFilters,
  viewer: Viewer,
): Promise<PersonListItem[]> {
  const sql = db();
  const rows = await sql<ListRow[]>`
    ${selectList(sql)}
    WHERE ${whereSql(sql, viewer, filters)}
    ORDER BY ${orderSql(sql, filters.sort)}`;
  await writeAudit({
    userId: viewer.id,
    action: "export",
    entity: "person",
    entityId: null,
    before: null,
    after: { filters, rowCount: rows.length },
  });
  return rows.map((r) => toListItem(r, viewer));
}

async function listItemById(
  id: string,
  viewer: Viewer,
): Promise<PersonListItem> {
  const sql = db();
  const [row] = await sql<ListRow[]>`${selectList(sql)} WHERE p.id = ${id}`;
  return toListItem(row, viewer);
}

type DupRow = {
  id: string;
  full_name: string;
  email_norm: string | null;
  phone_e164: string | null;
  company_norms: (string | null)[];
};

// normalise_company_name() from migration 003: the one rule for "same
// company name" (§12.2 a). Call it for a typed company before findDuplicate.
export async function normaliseCompanyName(
  name: string | null | undefined,
): Promise<string | null> {
  if (!name?.trim()) return null;
  const [r] = await db()`SELECT normalise_company_name(${name}) AS n`;
  return r.n;
}

// Candidates for spec §12.2: hard matches on email/phone, plus people whose
// normalised name matches. The pure findDuplicate decides what counts.
export async function dedupeCandidates(
  c: { fullName: string; emailNorm: string | null; phoneE164: string | null },
  excludeId: string | null,
) {
  const sql = db();
  const rows = await sql<DupRow[]>`
    SELECT p.id, p.full_name, p.email_norm, p.phone_e164,
           ARRAY[
             (SELECT co.name_norm FROM company_membership m
              JOIN company co ON co.id = m.company_id
              WHERE m.person_id = p.id AND m.end_date IS NULL AND co.deleted_at IS NULL
              ORDER BY m.created_at LIMIT 1),
             normalise_company_name(p.company_name_given)
           ] AS company_norms
    FROM person p
    WHERE p.deleted_at IS NULL AND p.merged_into_id IS NULL
      ${excludeId ? sql`AND p.id <> ${excludeId}` : sql``}
      AND (
        ${c.emailNorm ? sql`p.email_norm = ${c.emailNorm} OR` : sql``}
        ${c.phoneE164 ? sql`p.phone_e164 = ${c.phoneE164} OR` : sql``}
        ${
          normaliseName(c.fullName)
            ? sql`regexp_replace(lower(p.full_name), '[[:space:].''’-]', '', 'g') = ${normaliseName(c.fullName)}`
            : sql`false`
        }
      )
    -- Hard matches first, so the cap can never hide one.
    ORDER BY (
      ${c.emailNorm ? sql`coalesce(p.email_norm = ${c.emailNorm}, false)` : sql`false`}
      OR ${c.phoneE164 ? sql`coalesce(p.phone_e164 = ${c.phoneE164}, false)` : sql`false`}
    ) DESC
    LIMIT 200`;
  return rows.map((r) => ({
    id: r.id,
    fullName: r.full_name,
    emailNorm: r.email_norm,
    phoneE164: r.phone_e164,
    companyNorms: r.company_norms.filter((n): n is string => n !== null),
  }));
}

export type CreatePersonResult =
  | { kind: "created"; person: PersonListItem }
  | {
      kind: "duplicate";
      on: "email" | "phone";
      // `bare`: only the phone matched, and their record is a WhatsApp contact
      // holding nothing but a nickname and the number.
      existing: { id: string; fullName: string; bare?: boolean };
    };

// A person made from a WhatsApp chat that nobody has filled in: no email, IC,
// company, sign-up, payment (they hang on a sign-up) or deal.
export async function isBareWhatsappContact(
  personId: string,
): Promise<boolean> {
  const [r] = await db()`
    SELECT (
      p.email IS NULL AND p.ic_number IS NULL AND p.company_name_given IS NULL
      AND p.erased_at IS NULL AND p.deleted_at IS NULL AND p.merged_into_id IS NULL
      AND (p.wati_contact_id IS NOT NULL
           OR EXISTS (SELECT 1 FROM conversation c WHERE c.person_id = p.id))
      AND NOT EXISTS (SELECT 1 FROM company_membership m WHERE m.person_id = p.id)
      AND NOT EXISTS (SELECT 1 FROM enrolment e
                      WHERE e.person_id = p.id OR e.booker_person_id = p.id)
      AND NOT EXISTS (SELECT 1 FROM deal d WHERE d.person_id = p.id)
    ) AS bare
    FROM person p WHERE p.id = ${personId}`;
  return r?.bare === true;
}

const blankToNull = (s: string | undefined) => (s ? s : null);

export async function createPerson(
  input: PersonInput,
  viewer: Viewer,
): Promise<CreatePersonResult> {
  const email = blankToNull(input.email);
  const phone = blankToNull(input.phone);
  const emailNorm = email ? normalizeEmail(email) : null;
  const phoneE164 = phone ? normalizePhoneE164(phone) : null;
  const candidate = {
    fullName: input.fullName,
    emailNorm,
    phoneE164,
    companyNorm: null,
  };

  return withTransaction(async (): Promise<CreatePersonResult> => {
    // Spec §12.2 runs on every person create, from any route.
    const dup = findDuplicate(
      candidate,
      await dedupeCandidates(candidate, null),
    );
    if (dup.kind === "hard")
      return {
        kind: "duplicate",
        on: dup.on,
        existing: {
          id: dup.match.id,
          fullName: dup.match.fullName,
          ...(dup.on === "phone" && {
            bare: await isBareWhatsappContact(dup.match.id),
          }),
        },
      };

    // Spec §4: an unnormalisable phone is kept and flagged, never dropped.
    const reviewCode =
      phone && !phoneE164
        ? "phone_unnormalised"
        : dup.kind === "soft"
          ? `possible_duplicate_${dup.on}`
          : null;
    const needsReview = reviewCode !== null;
    const sql = db();
    const [row] = await sql`
      INSERT INTO person (full_name, preferred_name, email, phone, phone_e164,
                          whatsapp_e164, preferred_language, job_title, ic_number,
                          notes, needs_review, needs_review_reason, created_by)
      VALUES (${input.fullName}, ${blankToNull(input.preferredName)}, ${email},
              ${phone}, ${phoneE164}, ${phoneE164}, ${input.preferredLanguage},
              ${blankToNull(input.jobTitle)}, ${blankToNull(input.icNumber)},
              ${blankToNull(input.notes)},
              ${needsReview}, ${reviewCode}, ${viewer.id})
      RETURNING id`;
    // §12.9: a manual create is not an activity — last_activity_at stays null.

    // §12.2 rule 3 / §7.1: a soft match also records WHO the new person may
    // duplicate, in the same transaction. Without it the flag says "someone"
    // and §9.3 has nothing to open.
    if (dup.kind === "soft")
      await raiseDuplicateTask(
        row.id,
        { id: dup.match.id, fullName: dup.match.fullName },
        viewer,
      );

    await writeAudit({
      userId: viewer.id,
      action: "create",
      entity: "person",
      entityId: row.id,
      before: null,
      after: {
        ...input,
        // The audit log can't be erased, so it never holds the number.
        icNumber: input.icNumber ? "••••" : undefined,
        needsReview,
        reviewReason:
          dup.kind === "soft" ? SOFT_REASON_TEXT[dup.on] : undefined,
      },
    });
    return { kind: "created", person: await listItemById(row.id, viewer) };
  });
}

export type BulkChange =
  | { kind: "assignOwner"; ownerId: string | null }
  | { kind: "addTag"; tagId: string };

export class InvalidBulkChange extends Error {}

export async function bulkUpdatePeople(
  ids: string[],
  change: BulkChange,
  viewer: Viewer,
): Promise<{ updated: number }> {
  const validIds = ids.filter(isUuid);

  return withTransaction(async () => {
    const sql = db();
    let ownerId: string | null = null;
    if (change.kind === "assignOwner" && change.ownerId) {
      const [owner] = isUuid(change.ownerId)
        ? await sql`SELECT id FROM app_user WHERE id = ${change.ownerId} AND is_active`
        : [];
      if (!owner) throw new InvalidBulkChange("That owner doesn't exist.");
      ownerId = owner.id;
    }
    if (change.kind === "addTag") {
      const [tag] = isUuid(change.tagId)
        ? await sql`SELECT id FROM tag WHERE id = ${change.tagId} AND is_active`
        : [];
      if (!tag) throw new InvalidBulkChange("That tag doesn't exist.");
    }
    if (!validIds.length) return { updated: 0 };

    // Only people this viewer can see (part_time: assigned ones) are touched.
    const targets = await sql<{ id: string; owner_user_id: string | null }[]>`
      SELECT p.id, p.owner_user_id FROM person p
      WHERE p.id IN ${sql(validIds)} AND ${visibleSql(sql, viewer)}
      FOR UPDATE`;
    if (!targets.length) return { updated: 0 };
    const targetIds = targets.map((t) => t.id);

    if (change.kind === "assignOwner") {
      await sql`UPDATE person SET owner_user_id = ${ownerId}
                WHERE id IN ${sql(targetIds)}`;
    } else {
      await sql`
        INSERT INTO person_tag (person_id, tag_id, tagged_by)
        SELECT id, ${change.tagId}, ${viewer.id}
        FROM person WHERE id IN ${sql(targetIds)}
        ON CONFLICT DO NOTHING`;
    }

    for (const t of targets)
      await writeAudit({
        userId: viewer.id,
        action: "update",
        entity: "person",
        entityId: t.id,
        before:
          change.kind === "assignOwner"
            ? { ownerUserId: t.owner_user_id }
            : null,
        after:
          change.kind === "assignOwner"
            ? { ownerUserId: ownerId }
            : { addedTagId: change.tagId },
      });
    return { updated: targets.length };
  });
}

// §7.1: {id, fullName} of active users, nothing else.
export async function listOwnerOptions(): Promise<OwnerOption[]> {
  const sql = db();
  const rows = await sql`
    SELECT id, full_name FROM app_user WHERE is_active ORDER BY full_name`;
  return rows.map((r) => ({ id: r.id, fullName: r.full_name }));
}

export async function listTagOptions(): Promise<TagOption[]> {
  const sql = db();
  const rows = await sql`
    SELECT id, name FROM tag WHERE is_active ORDER BY lower(name)`;
  return rows.map((r) => ({ id: r.id, name: r.name }));
}

// Who already has this phone, and whether it is only a WhatsApp contact (a
// nickname and the number). Read-only: "Add several people" shows it before
// saving so staff can say it is somebody else.
export async function findPhoneMatch(
  phone: string,
): Promise<{ id: string; fullName: string; bare: boolean } | null> {
  const e164 = normalizePhoneE164(phone);
  if (!e164) return null;
  const [r] = await db()`
    SELECT id, full_name FROM person
    WHERE phone_e164 = ${e164} AND deleted_at IS NULL AND merged_into_id IS NULL
    LIMIT 1`;
  return r
    ? {
        id: r.id as string,
        fullName: r.full_name as string,
        bare: await isBareWhatsappContact(r.id as string),
      }
    : null;
}
