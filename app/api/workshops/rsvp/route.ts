import type { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, forbidden, validationError } from "@/lib/api/errors";
import { getCurrentUser } from "@/lib/auth/current-user";
import { recordWorkshopRsvps } from "@/lib/home/workshop-rsvp";
import { canSetWorkshopGoal } from "@/lib/home/workshops";
import { isValidEmail } from "@/lib/format/email";

// POST /api/workshops/rsvp — staff record Free workshop RSVPs that arrived
// outside the CRM (e.g. an opt-in page that writes to a Google Sheet). Each
// attendee becomes a person (matched on email/phone) plus one touchpoint on
// the workshop's form name, so Home's Free workshops section counts them.
// Leads only: no deal, no enrolment, no automation. Safe to repeat.
const bodySchema = z.object({
  title: z.string().trim().min(1).max(200),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  attendees: z
    .array(
      z.object({
        fullName: z.string().trim().min(1).max(200),
        email: z
          .string()
          .trim()
          .refine(isValidEmail, "Enter a valid email address")
          .optional()
          .or(z.literal("")),
        phone: z.string().trim().max(50).optional(),
        jobTitle: z.string().trim().max(200).optional(),
        preferredLanguage: z.enum(["en", "zh"]).optional(),
      }),
    )
    .min(1)
    .max(500),
});

export async function POST(request: NextRequest) {
  const viewer = await getCurrentUser();
  if (!viewer) return apiError(401, "unauthenticated", "Sign in to continue.");
  if (!canSetWorkshopGoal(viewer))
    return forbidden(viewer, request, {
      what: "workshop RSVPs",
      resource: "settings",
    });

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error);

  try {
    return Response.json(await recordWorkshopRsvps(viewer, parsed.data));
  } catch (e) {
    if (e instanceof RangeError)
      return apiError(400, "validation_failed", e.message);
    throw e;
  }
}
