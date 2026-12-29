import { apiError, forbidden } from "../api/errors.ts";
import type { Viewer } from "../auth/permissions.ts";
import { enumLabel } from "../classes/types.ts";
import type { EnrolmentWriteResult } from "./service.ts";

// One place that turns an enrolment write result into its §7 status code,
// shared by create, status change and transfer, so they cannot drift. The §13
// rule holds throughout: every message says what happened and what to do next.
export async function enrolmentWriteResponse(
  result: EnrolmentWriteResult,
  viewer: Viewer,
  request: Request,
  what: string,
): Promise<Response> {
  switch (result.kind) {
    case "ok":
      return Response.json({ id: result.id, version: result.version });
    case "created":
      return Response.json(
        { id: result.id, version: result.version },
        { status: 201 },
      );
    case "transferred":
      return Response.json({
        id: result.id,
        version: result.version,
        newEnrolmentId: result.newEnrolmentId,
        toClassCode: result.toClassCode,
      });
    case "forbidden":
      return forbidden(viewer, request, { what, resource: "enrolment" });
    case "not_found":
      return apiError(404, "not_found", "This enrolment doesn't exist.");
    case "stale":
      return apiError(
        409,
        "stale_edit",
        "Someone else changed this enrolment while you were reading it. Reload to see their version.",
      );
    // §12.4: the move is not on the diagram. The message names where this
    // enrolment may go instead, so nobody has to guess the next step.
    case "illegal_transition":
      return apiError(
        422,
        "illegal_transition",
        result.allowed.length
          ? `An enrolment that is ${enumLabel(result.from).toLowerCase()} can't become ${enumLabel(result.to).toLowerCase()}. It can become: ${result.allowed.map((s) => enumLabel(s).toLowerCase()).join(", ")}.`
          : `An enrolment that is ${enumLabel(result.from).toLowerCase()} can't change status.`,
      );
    // §12.1: the database refuses to oversell, so this is where that lands.
    case "no_seats":
      return apiError(
        409,
        "no_seats",
        "This class has no seats left. Free a seat in it, or choose another class.",
      );
    // §5: one live enrolment per person per class.
    case "duplicate":
      return apiError(
        409,
        "already_enrolled",
        "This person already has an enrolment in this class. Open that enrolment instead.",
        result.enrolmentId
          ? { existing: { id: result.enrolmentId, fullName: result.classCode } }
          : undefined,
      );
    case "not_transferable":
      return apiError(
        422,
        "not_transferable",
        `Only a confirmed or no-show enrolment can be transferred. This one is ${enumLabel(result.status).toLowerCase()}.`,
      );
    case "deal_course_mismatch":
      return apiError(
        422,
        "deal_course_mismatch",
        "That class runs a different course than this deal. Change the deal's course, or pick a class that runs it.",
      );
    case "bad_booker":
      return apiError(
        422,
        "bad_booker",
        result.reason === "self"
          ? "Booked by is for someone else who booked the seat. If the student booked it themselves, remove it."
          : "The person in Booked by was deleted or merged. Pick someone else.",
      );
    case "booker_locked":
      return apiError(
        409,
        "booker_locked",
        "Booked by can't change while the seat is reserved, because the booker's payment confirms it. Change it after the seat is confirmed.",
      );
    case "same_class":
      return apiError(
        422,
        "same_class",
        "This enrolment is already in that class. Pick a different one.",
      );
    case "class_cancelled":
      return apiError(
        422,
        "class_cancelled",
        "That class is cancelled. Pick a different one.",
      );
  }
}
