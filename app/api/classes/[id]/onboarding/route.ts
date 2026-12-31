import type { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, forbidden, validationError } from "@/lib/api/errors";
import { getCurrentUser } from "@/lib/auth/current-user";
import { canWriteClass } from "@/lib/auth/permissions";
import {
  saveLinks,
  saveWording,
  sendOnboarding,
  sendTest,
  setAutomatic,
  setConfirmation,
  setOnboardingOn,
  setReminder,
} from "@/lib/classes/onboarding";

const wording = {
  subject: z.string().trim().max(200),
  body: z.string().max(100_000),
};
const body = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("save"),
    ...wording,
    slot: z.enum(["first", "second"]).optional(),
  }),
  z.object({ action: z.literal("test"), ...wording }),
  z.object({
    action: z.literal("links"),
    whatsapp: z.string().trim().max(500),
    portal: z.string().trim().max(500),
  }),
  z.object({
    action: z.literal("send"),
    ...wording,
    enrolmentIds: z.array(z.uuid()).min(1).max(500),
    again: z.record(z.uuid(), z.number().int().min(0)).optional(),
  }),
  z.object({ action: z.literal("remind"), on: z.boolean() }),
  z.object({ action: z.literal("switch"), on: z.boolean() }),
  z.object({ action: z.literal("auto"), on: z.boolean() }),
  z.object({ action: z.literal("confirmation"), on: z.boolean() }),
]);

// POST /api/classes/:id/onboarding — the class's onboarding email: save the
// wording, test it on yourself, send it, switch sending on and off, or switch
// this class's reminder or automatic emails on and off.
export async function POST(
  request: NextRequest,
  ctx: RouteContext<"/api/classes/[id]/onboarding">,
) {
  const viewer = await getCurrentUser();
  if (!viewer) return apiError(401, "unauthenticated", "Sign in to continue.");
  if (!canWriteClass(viewer))
    return forbidden(viewer, request, {
      what: "send class onboarding emails",
      resource: "class",
    });
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error);

  const { id } = await ctx.params;
  const d = parsed.data;
  const result =
    d.action === "switch"
      ? await setOnboardingOn(d.on, viewer)
      : d.action === "links"
        ? await saveLinks(id, d, viewer)
        : d.action === "confirmation"
          ? await setConfirmation(d.on, viewer)
          : d.action === "save"
            ? await saveWording(id, d, viewer, d.slot)
            : d.action === "auto"
              ? await setAutomatic(id, d.on, viewer)
              : d.action === "remind"
                ? await setReminder(id, d.on, viewer)
                : d.action === "test"
                  ? await sendTest(id, d, viewer)
                  : await sendOnboarding(
                      id,
                      d,
                      d.enrolmentIds,
                      viewer,
                      {},
                      d.again,
                    );
  if (!result.ok)
    return apiError(result.status, "onboarding_refused", result.message);
  return Response.json(result);
}
