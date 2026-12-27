import type { Viewer } from "../auth/permissions.ts";
import { withNewPerson } from "../people/with-new-person.ts";
import type { DealCreateWithPersonBody } from "../validation/deal.ts";
import { type CreateResult, createDeal } from "./detail-service.ts";

// "New deal" for someone the CRM does not have yet: the person and the deal in
// one step, both or neither (lib/people/with-new-person.ts has the rules: the
// People screen's dedupe, no consent, no message).
export type CreateWithPersonResult =
  | CreateResult
  | { kind: "no_person_rights" }
  | {
      kind: "duplicate";
      on: "email" | "phone";
      existing: { id: string; fullName: string };
    };

export async function createDealWithNewPerson(
  body: DealCreateWithPersonBody,
  viewer: Viewer,
): Promise<CreateWithPersonResult> {
  const { newPerson, ...deal } = body;
  const made = await withNewPerson(
    newPerson,
    viewer,
    (personId) => createDeal({ ...deal, personId }, viewer),
    (r) => r.kind === "created",
  );
  if (made.kind === "made") return made.result;
  if (made.kind === "no_person_rights") return made;
  return {
    kind: "duplicate",
    on: made.on,
    existing: made.existing,
  };
}
