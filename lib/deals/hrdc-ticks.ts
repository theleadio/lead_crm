import { writeAudit } from "../audit.ts";
import {
  canConfirmHrdcMoney,
  canWriteDealIn,
  type Viewer,
} from "../auth/permissions.ts";
import { isUuid } from "../people/service.ts";
import { db, withTransaction } from "../sql.ts";
import { getDealDetail, type UpdateResult } from "./detail-service.ts";
import { missingHrdcFields } from "./stage-rules.ts";
import { advanceHrdc } from "./stage-service.ts";

export type HrdcTick = "jd14" | "claimed";

// "JD14 received" and "HRDC claim submitted" on an HRDC deal: when, and who.
// "Money in" is not here: it is the move to the last stage, so it is never
// stored twice (moveDealStage).
export async function setHrdcTick(
  dealId: string,
  tick: HrdcTick,
  on: boolean,
  ifMatch: number,
  viewer: Viewer,
): Promise<UpdateResult> {
  const allowed =
    tick === "claimed"
      ? canConfirmHrdcMoney(viewer)
      : canWriteDealIn(viewer, "corporate");
  if (!allowed) return { kind: "forbidden" };
  if (!isUuid(dealId)) return { kind: "not_found" };

  return withTransaction(async (): Promise<UpdateResult> => {
    const sql = db();
    const [deal] = await sql`
      SELECT pipeline, stage, version::int AS version, hrdc_grant_ref,
             hrdc_approval_date::text AS approval, hrdc_jd14_at::text AS jd14_at,
             hrdc_claimed_at::text AS claimed_at
      FROM deal WHERE id = ${dealId} AND deleted_at IS NULL FOR UPDATE`;
    if (!deal) return { kind: "not_found" };
    if (deal.version !== ifMatch) return { kind: "stale" };
    const refuse = (message: string): UpdateResult => ({
      kind: "invalid",
      fields: { [tick]: message },
    });
    if (deal.pipeline !== "corporate")
      return refuse("This deal isn't on the HRDC board.");

    const [atCol, byCol] =
      tick === "jd14"
        ? ["hrdc_jd14_at", "hrdc_jd14_by"]
        : ["hrdc_claimed_at", "hrdc_claimed_by"];
    const before = (tick === "jd14" ? deal.jd14_at : deal.claimed_at) as
      string | null;
    if (Boolean(before) !== on) {
      const field = tick === "jd14" ? "jd14At" : "claimedAt";
      if (
        !on &&
        missingHrdcFields(
          {
            hrdcGrantRef: deal.hrdc_grant_ref,
            hrdcApprovalDate: deal.approval,
            jd14At: deal.jd14_at,
            claimedAt: deal.claimed_at,
            [field]: null,
          },
          deal.stage,
        ).includes(field)
      )
        return refuse("Move the deal back a stage first.");

      const set = {
        [atCol]: on ? new Date() : null,
        [byCol]: on ? viewer.id : null,
      };
      await sql`UPDATE deal SET ${sql(set)} WHERE id = ${dealId}`;
      await writeAudit({
        userId: viewer.id,
        action: "update",
        entity: "deal",
        entityId: dealId,
        before: { [atCol]: before },
        after: set,
      });
      if (on) await advanceHrdc(dealId, viewer);
    }
    const r = await getDealDetail(dealId, viewer);
    return r.kind === "ok" ? r : { kind: "not_found" };
  });
}
