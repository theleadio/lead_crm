import type { Viewer } from "../auth/permissions.ts";
import { canAddPersonStandalone } from "../auth/permissions.ts";
import { createPerson } from "../people/service.ts";
import { withTransaction } from "../sql.ts";
import type { DealCreateWithPersonBody } from "../validation/deal.ts";
import { type CreateResult, createDeal } from "./detail-service.ts";

// "New deal" for someone the CRM does not have yet: the person and the deal in
// one step, both or neither. The person goes through the same dedupe as the
// People screen (§12.2: same email, or the same phone however it is written,
// finds the existing person). Then nothing is created, and the caller offers
// that person instead of a second record.
//
// A new person here gets no marketing consent and no message: createPerson
// writes the person and an audit row only, and a deal opening in `new` raises
// no event.
export type CreateWithPersonResult =
  | CreateResult
  | { kind: "no_person_rights" }
  | {
      kind: "duplicate";
      on: "email" | "phone";
      existing: { id: string; fullName: string };
    };

class Undo extends Error {
  result: CreateWithPersonResult;
  constructor(result: CreateWithPersonResult) {
    super("undo");
    this.result = result;
  }
}

export async function createDealWithNewPerson(
  body: DealCreateWithPersonBody,
  viewer: Viewer,
): Promise<CreateWithPersonResult> {
  if (!canAddPersonStandalone(viewer)) return { kind: "no_person_rights" };
  const { newPerson, ...deal } = body;
  try {
    return await withTransaction(async (): Promise<CreateWithPersonResult> => {
      const made = await createPerson(newPerson, viewer);
      if (made.kind === "duplicate") throw new Undo(made);
      const result = await createDeal(
        { ...deal, personId: made.person.id },
        viewer,
      );
      // No deal: the person is rolled back with it.
      if (result.kind !== "created") throw new Undo(result);
      return result;
    });
  } catch (e) {
    if (e instanceof Undo) return e.result;
    throw e;
  }
}
