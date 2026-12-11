import type { Viewer } from "../auth/permissions.ts";
import { db } from "../sql.ts";
import { mergePeople } from "./merge-service.ts";

// Bulk clean-up of the flagged duplicates (Shawn, 11 Dec): when the soft match
// says "same name AND same phone (last 7 digits)" or "same name AND same email
// username", the two records are the same person, so merge them. "Same name
// and company" is NOT included: that one is left for a person to judge.
//
// Same rules as the single merge (merge-service.ts): super_admin only,
// irreversible, merge_person() does the moving and writes its own audit row.
// The newer record (the flagged one) is merged INTO the one it matched, which
// is the older one.

const AUTO_REASONS = ["possible_duplicate_phone", "possible_duplicate_email"];

// Merging runs one pair at a time inside a request, so a click does a batch,
// not all of them.
export const BULK_BATCH = 25;

export type AutoPair = {
  sourceId: string;
  targetId: string;
  reason: "phone" | "email";
  // "flagged": the soft match already raised a review task. "exact": the same
  // email or phone sits on two live records that were never flagged.
  origin: "flagged" | "exact";
  source: { name: string; email: string | null; phone: string | null };
  target: { name: string; email: string | null; phone: string | null };
};

export async function listAutoMergePairs(limit?: number): Promise<{
  total: number;
  byReason: { phone: number; email: number };
  // Same phone but no shared word in the names (e.g. a family phone): shown
  // for a person to judge, never merged here.
  skippedDifferentName: number;
  pairs: AutoPair[];
}> {
  const sql = db();
  const rows = await sql`
    SELECT p.id AS source_id, o.id AS target_id, p.needs_review_reason AS reason,
           p.full_name AS s_name, p.email AS s_email, p.phone AS s_phone,
           o.full_name AS t_name, o.email AS t_email, o.phone AS t_phone
    FROM task t
    JOIN person p ON p.id = t.person_id
    JOIN person o ON o.id = t.related_person_id
    WHERE t.type = 'review_duplicate' AND t.done_at IS NULL
      AND p.needs_review AND p.needs_review_reason = ANY(${AUTO_REASONS})
      AND p.deleted_at IS NULL AND p.merged_into_id IS NULL AND p.erased_at IS NULL
      AND o.deleted_at IS NULL AND o.merged_into_id IS NULL AND o.erased_at IS NULL
      AND p.id <> o.id
    ORDER BY t.created_at, t.id`;
  const flagged: AutoPair[] = rows.map((r) => ({
    sourceId: r.source_id,
    targetId: r.target_id,
    reason: r.reason === "possible_duplicate_phone" ? "phone" : "email",
    origin: "flagged" as const,
    source: { name: r.s_name, email: r.s_email, phone: r.s_phone },
    target: { name: r.t_name, email: r.t_email, phone: r.t_phone },
  }));

  // Exact matches never flagged (imports can skip the create-time check). The
  // oldest live record of each email / phone is kept; the rest merge into it.
  // An email is one person. A phone also needs a shared word in the names.
  const exact = await sql`
    WITH live AS (
      SELECT id, full_name, email, phone, email_norm, phone_e164, created_at
      FROM person
      WHERE deleted_at IS NULL AND merged_into_id IS NULL AND erased_at IS NULL
    ), ranked AS (
      SELECT *,
        first_value(id) OVER (PARTITION BY email_norm ORDER BY created_at, id) AS e_keep,
        first_value(id) OVER (PARTITION BY phone_e164 ORDER BY created_at, id) AS p_keep
      FROM live
    )
    SELECT r.id AS source_id, k.id AS target_id,
           CASE WHEN r.email_norm IS NOT NULL AND r.e_keep <> r.id THEN 'email' ELSE 'phone' END AS reason,
           r.full_name AS s_name, r.email AS s_email, r.phone AS s_phone,
           k.full_name AS t_name, k.email AS t_email, k.phone AS t_phone,
           EXISTS (
             SELECT 1 FROM unnest(regexp_split_to_array(lower(r.full_name), '[^a-z0-9\u4e00-\u9fff]+')) a
             JOIN unnest(regexp_split_to_array(lower(k.full_name), '[^a-z0-9\u4e00-\u9fff]+')) b ON a = b
             WHERE length(a) >= 2
           ) AS same_word
    FROM ranked r
    JOIN live k ON k.id = CASE
         WHEN r.email_norm IS NOT NULL AND r.e_keep <> r.id THEN r.e_keep
         ELSE r.p_keep END
    WHERE (r.email_norm IS NOT NULL AND r.e_keep <> r.id)
       OR (r.phone_e164 IS NOT NULL AND r.p_keep <> r.id)
    ORDER BY r.created_at, r.id`;
  const taken = new Set(flagged.map((p) => p.sourceId));
  let skippedDifferentName = 0;
  const exactPairs: AutoPair[] = [];
  for (const r of exact) {
    if (taken.has(r.source_id)) continue;
    if (r.reason === "phone" && !r.same_word) {
      skippedDifferentName++;
      continue;
    }
    taken.add(r.source_id);
    exactPairs.push({
      sourceId: r.source_id,
      targetId: r.target_id,
      reason: r.reason,
      origin: "exact",
      source: { name: r.s_name, email: r.s_email, phone: r.s_phone },
      target: { name: r.t_name, email: r.t_email, phone: r.t_phone },
    });
  }
  const pairs = [...flagged, ...exactPairs];
  return {
    skippedDifferentName,
    total: pairs.length,
    byReason: {
      phone: pairs.filter((p) => p.reason === "phone").length,
      email: pairs.filter((p) => p.reason === "email").length,
    },
    pairs: limit === undefined ? pairs : pairs.slice(0, limit),
  };
}

export type BulkMergeResult = {
  merged: number;
  skipped: number;
  remaining: number;
};

export async function mergeAutoPairs(
  viewer: Viewer,
  batch = BULK_BATCH,
): Promise<BulkMergeResult> {
  if (viewer.role !== "super_admin")
    return { merged: 0, skipped: 0, remaining: 0 };
  const { pairs } = await listAutoMergePairs(batch);
  let merged = 0;
  let skipped = 0;
  for (const p of pairs) {
    // A person can sit in more than one pair: if an earlier merge in this
    // batch already took them away, this one answers not_found or conflict.
    const r = await mergePeople(
      p.sourceId,
      { targetId: p.targetId, fields: {} },
      viewer,
    ).catch(() => null);
    if (r?.kind === "merged") merged++;
    else skipped++;
  }
  const after = await listAutoMergePairs(0);
  return { merged, skipped, remaining: after.total };
}
