// Events where each phone number may sign up once (one session each). A second
// sign-up with the same number is refused and the first is kept.
import { parseWorkshopForm } from "../import/ghl-forms.ts";

const EVENTS = [{ title: "AI365 Space Grand Opening", date: "2027-01-11" }];

// What the visitor reads on a second try. Change the wording here.
export const ALREADY_REGISTERED_MESSAGE = "You're already registered.";

// The number as typed, kept in the person's note: a sign-up matched by email to
// someone already in the CRM does not change the phone on their record.
export const typedPhoneNote = (phoneE164: string) =>
  `Phone on this sign-up: ${phoneE164}`;

export class AlreadyRegisteredError extends Error {}

export function oneSignUpOnly(formName: string): boolean {
  const form = parseWorkshopForm(formName);
  return (
    !!form &&
    EVENTS.some((e) => e.date === form.date && form.title.includes(e.title))
  );
}
