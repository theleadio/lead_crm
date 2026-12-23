import { writeAudit } from "../audit.ts";
import { canConfirmHrdcMoney, type Viewer } from "../auth/permissions.ts";
import { isUuid } from "../people/service.ts";
import { db, withTransaction } from "../sql.ts";
import type { LeadInput } from "../validation/public.ts";
import { getDealDetail, type UpdateResult } from "./detail-service.ts";
import { sameName } from "./hrdc-paste.ts";
import type { HrdcRequest } from "./types.ts";

// What the website's HRDC form says about the company and its participants,
// held on the deal until Finance checks and saves it: anyone can fill in a
// public form, so nobody gets a record or a seat from it unchecked. It holds IC
// numbers, so it never goes in the audit log and is removed as it is saved.

type Waiting = Omit<HrdcRequest["people"][number], "key">;

// The same person on a second form. The name must match: colleagues often share
// one email, and an extra row can be removed but a lost one is never seen.
const samePerson = (a: Waiting, b: Waiting) =>
  sameName(a.fullName, b.fullName) &&
  (a.email
    ? a.email.toLowerCase() === b.email.toLowerCase()
    : !b.email && a.phone === b.phone && a.icNumber === b.icNumber);

export async function holdRequest(
  dealId: string,
  input: LeadInput,
): Promise<void> {
  if (!input.participants.length && !input.companyAddress) return;
  const sql = db();
  const [deal] = await sql`
    SELECT hrdc_request FROM deal WHERE id = ${dealId} FOR UPDATE`;
  const old = deal.hrdc_request as HrdcRequest | null;
  const people = input.participants.map((p) => ({
    key: crypto.randomUUID(),
    ...p,
  }));
  // A second form adds to a list nobody has saved yet, and corrects whoever
  // is in both.
  const kept = (old?.people ?? []).filter(
    (o) => !people.some((p) => samePerson(o, p)),
  );
  const request: HrdcRequest = {
    companyName: input.companyName ?? old?.companyName ?? "",
    companyAddress: input.companyAddress ?? old?.companyAddress ?? "",
    people: [...kept, ...people],
  };
  await sql`
    UPDATE deal SET hrdc_request = ${sql.json(request)} WHERE id = ${dealId}`;
}

// Takes the people Finance has dealt with off the list; the last one takes the
// whole request with them.
export async function settleRequest(
  dealId: string,
  done: string[],
  viewer: Viewer,
): Promise<UpdateResult> {
  if (!canConfirmHrdcMoney(viewer)) return { kind: "forbidden" };
  if (!isUuid(dealId)) return { kind: "not_found" };
  return withTransaction(async (): Promise<UpdateResult> => {
    const sql = db();
    const [deal] = await sql`
      SELECT hrdc_request FROM deal
      WHERE id = ${dealId} AND deleted_at IS NULL FOR UPDATE`;
    if (!deal) return { kind: "not_found" };
    const request = deal.hrdc_request as HrdcRequest | null;
    if (request) {
      const people = request.people.filter((p) => !done.includes(p.key));
      await sql`
        UPDATE deal
        SET hrdc_request = ${people.length ? sql.json({ ...request, people }) : null}
        WHERE id = ${dealId}`;
      await writeAudit({
        userId: viewer.id,
        action: "update",
        entity: "deal",
        entityId: dealId,
        before: { website_participants_waiting: request.people.length },
        after: { website_participants_waiting: people.length },
      });
    }
    const r = await getDealDetail(dealId, viewer);
    return r.kind === "ok" ? r : { kind: "not_found" };
  });
}
