import type { Viewer } from "../auth/permissions.ts";
import { canAddPersonStandalone } from "../auth/permissions.ts";
import { withTransaction } from "../sql.ts";
import type { PersonInput } from "../validation/person.ts";
import { createPerson } from "./service.ts";

// Add a person and something that needs them (a deal, a seat) in one step:
// both or neither. The person goes through the same dedupe as the People
// screen (§12.2: the same email, or the same phone however it is written,
// finds the existing person). Then nothing is created and the caller offers
// that person instead of a second record.
//
// Adding a person here gives no marketing consent and sends nothing:
// createPerson writes the person and an audit row only.
export type NewPersonOutcome<T> =
  | { kind: "made"; result: T }
  | { kind: "no_person_rights" }
  | {
      kind: "person_duplicate";
      on: "email" | "phone";
      existing: { id: string; fullName: string };
    };

class Undo extends Error {
  outcome: unknown;
  constructor(outcome: unknown) {
    super("undo");
    this.outcome = outcome;
  }
}

// `make` creates the rest for the new person and says whether it worked; when
// it did not, the person is rolled back with it and its own answer is kept.
export async function withNewPerson<T>(
  input: PersonInput,
  viewer: Viewer,
  make: (personId: string) => Promise<T>,
  worked: (result: T) => boolean,
): Promise<NewPersonOutcome<T>> {
  if (!canAddPersonStandalone(viewer)) return { kind: "no_person_rights" };
  try {
    return await withTransaction(async (): Promise<NewPersonOutcome<T>> => {
      const made = await createPerson(input, viewer);
      if (made.kind === "duplicate")
        throw new Undo({
          kind: "person_duplicate",
          on: made.on,
          existing: made.existing,
        });
      const result = await make(made.person.id);
      if (!worked(result)) throw new Undo({ kind: "made", result });
      return { kind: "made", result };
    });
  } catch (e) {
    if (e instanceof Undo) return e.outcome as NewPersonOutcome<T>;
    throw e;
  }
}

// The 409 body the screens read: the same one POST /api/people gives.
export function duplicateFields(o: {
  on: "email" | "phone";
  existing: { id: string; fullName: string };
}) {
  const what = o.on === "phone" ? "phone number" : "email";
  const name = o.existing.fullName || "another person";
  return {
    message: `This ${what} already belongs to ${name}.`,
    extra: {
      fields: { [o.on]: `Already belongs to ${name}` },
      existing: o.existing,
    },
  };
}
