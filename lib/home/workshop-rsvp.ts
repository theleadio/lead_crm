// Staff-entered Free workshop RSVPs (11 Dec 2026). Some opt-in pages post to a
// Google Sheet, not to /api/public/leads. Staff (or an agent signed in as
// staff) can record those sign-ups here: person + one touchpoint named
// "LEAD - <title> - <D Mon YYYY>", which Home's Free workshops section counts.
// Free workshops are leads only (Shawn, 11 Dec): no deal, no enrolment, no
// LeadCaptured event, no automation.
import { writeAudit } from "../audit.ts";
import { PermissionError, type Viewer } from "../auth/permissions.ts";
import { normalizeEmail } from "../format/email.ts";
import { parseWorkshopForm } from "../import/ghl-forms.ts";
import { createPerson } from "../people/service.ts";
import { db, withTransaction } from "../sql.ts";
import type { PersonInput } from "../validation/person.ts";
import { canSetWorkshopGoal } from "./workshops.ts";

const MON = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

// "LEAD - Claude Business Automations - 17 Dec 2026"
export function workshopFormName(title: string, date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return `LEAD - ${title} - ${d} ${MON[m - 1]} ${y}`;
}

export type RsvpInput = {
  title: string;
  date: string; // YYYY-MM-DD
  attendees: {
    fullName: string;
    email?: string;
    phone?: string;
    jobTitle?: string;
    preferredLanguage?: "en" | "zh";
  }[];
};

export type RsvpResult = {
  formName: string;
  added: number;
  alreadyRecorded: number;
  newPeople: number;
  matchedPeople: number;
};

export async function recordWorkshopRsvps(
  viewer: Viewer,
  input: RsvpInput,
): Promise<RsvpResult> {
  if (!canSetWorkshopGoal(viewer)) throw new PermissionError("settings");
  const formName = workshopFormName(input.title, input.date);
  const key = parseWorkshopForm(formName);
  if (!key || key.date !== input.date)
    throw new RangeError("title and date do not make a workshop form name");
  const slug = `${key.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-")}-${key.date}`;

  const out: RsvpResult = {
    formName,
    added: 0,
    alreadyRecorded: 0,
    newPeople: 0,
    matchedPeople: 0,
  };
  for (const a of input.attendees) {
    const email = a.email?.trim() ?? "";
    const person: PersonInput = {
      fullName: a.fullName.trim(),
      email,
      phone: a.phone?.trim() ?? "",
      jobTitle: a.jobTitle?.trim(),
      preferredLanguage: a.preferredLanguage ?? key.language,
    };
    const made = await createPerson(person, viewer);
    let personId: string;
    if (made.kind === "created") {
      personId = made.person.id;
      out.newPeople++;
    } else {
      personId = made.existing.id;
      out.matchedPeople++;
    }
    const who = email ? normalizeEmail(email) : personId;
    const ref = `workshop-rsvp:${slug}:${who}`;
    await withTransaction(async () => {
      const sql = db();
      const [{ n }] = await sql`
        SELECT count(*)::int AS n FROM touchpoint WHERE person_id = ${personId}`;
      const rows = await sql`
        INSERT INTO touchpoint (person_id, channel, form_name, is_first_touch,
                                external_ref, created_by)
        VALUES (${personId}, 'web_form', ${formName}, ${n === 0}, ${ref},
                ${viewer.id})
        ON CONFLICT (channel, external_ref) WHERE external_ref IS NOT NULL
        DO NOTHING
        RETURNING id`;
      if (rows.length === 0) out.alreadyRecorded++;
      else {
        out.added++;
        await writeAudit({
          userId: viewer.id,
          action: "create",
          entity: "workshop_rsvp",
          entityId: rows[0].id as string,
          before: null,
          after: { personId, formName },
        });
      }
    });
  }
  return out;
}
