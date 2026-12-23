import type { NextRequest } from "next/server";
import { apiError, forbidden } from "@/lib/api/errors";
import { getCurrentUser } from "@/lib/auth/current-user";
import { attachPaymentProof, readPaymentProof } from "@/lib/payments/service";

// GET /api/payments/:id/proof — §9.12, §14, §6. Mints a short-lived signed URL
// for one proof and redirects to it, so nothing in a rendered page holds a URL
// that outlives the click. The read is audit-logged, as every sight of a
// payment record is (§6).
export async function GET(
  request: NextRequest,
  ctx: RouteContext<"/api/payments/[id]/proof">,
) {
  const viewer = await getCurrentUser();
  if (!viewer) return apiError(401, "unauthenticated", "Sign in to continue.");

  const { id } = await ctx.params;
  const result = await readPaymentProof(id, viewer);
  switch (result.kind) {
    case "ok":
      // 302, not 307: the signed URL answers a plain GET, and the redirect is
      // never cached because the URL behind it expires (§14).
      return Response.redirect(result.url, 302);
    case "forbidden":
      return forbidden(viewer, request, {
        what: "payment proofs",
        resource: "payment",
      });
    case "not_found":
      return apiError(404, "not_found", "This payment has no proof on file.");
  }
}

// POST /api/payments/:id/proof — adds the slip to a manual payment saved
// without one ("No proof"). Body: { proofKey } from POST /api/uploads/sign.
export async function POST(
  request: NextRequest,
  ctx: RouteContext<"/api/payments/[id]/proof">,
) {
  const viewer = await getCurrentUser();
  if (!viewer) return apiError(401, "unauthenticated", "Sign in to continue.");
  const body = (await request.json().catch(() => null)) as {
    proofKey?: unknown;
  } | null;
  const key = typeof body?.proofKey === "string" ? body.proofKey.trim() : "";
  if (!key || key.includes("..") || key.startsWith("/") || key.length > 200)
    return apiError(400, "validation_failed", "Attach the payment proof");
  const { id } = await ctx.params;
  const result = await attachPaymentProof(id, key, viewer);
  switch (result.kind) {
    case "ok":
      return Response.json({ ok: true });
    case "forbidden":
      return forbidden(viewer, request, {
        what: "payments",
        resource: "payment",
      });
    case "not_found":
      return apiError(404, "not_found", "That payment doesn't exist.");
    case "already_has_proof":
      return apiError(
        409,
        "already_has_proof",
        "This payment already has a proof.",
      );
    case "proof_not_yours":
      return apiError(
        400,
        "proof_not_yours",
        "That proof belongs to a different enrolment. Attach the file again.",
      );
    case "proof_missing":
      return apiError(
        400,
        "proof_missing",
        "The proof didn't finish uploading. Attach the file again.",
      );
    case "proof_rejected":
      return apiError(
        400,
        "proof_rejected",
        "That file isn't an allowed proof (photo or PDF up to 10MB).",
      );
  }
}
