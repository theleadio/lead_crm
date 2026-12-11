import { apiError } from "@/lib/api/errors";
import {
  checkSignupKey,
  dryRunTab,
  MAX_TAB_ROWS,
  signupBodySchema,
} from "@/lib/sync/signups";

// POST /api/sync/signups — the LEAD Program Signup 2026 sheet pushes one tab at
// a time (scripts/apps-script/signup-sheet-push.gs). Server to server: no
// session, no browser. Closed unless SIGNUP_SYNC_KEY is set. DRY RUN ONLY: the
// answer is per-class counts of how the sheet and the CRM differ, never a
// name, email or phone, and nothing is written.
const MAX_BYTES = 1_000_000;

export async function POST(request: Request) {
  const key = checkSignupKey(process.env, request.headers.get("x-api-key"));
  if (key === "unconfigured")
    return apiError(
      503,
      "sync_not_configured",
      "The sign-up sync is not set up.",
    );
  if (key === "bad")
    return apiError(401, "unauthorised", "That key isn't valid.");

  const text = await request.text();
  if (text.length > MAX_BYTES)
    return apiError(
      413,
      "too_large",
      `Send at most ${MAX_TAB_ROWS} rows per tab.`,
    );
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return apiError(400, "bad_json", "The body isn't valid JSON.");
  }
  const body = signupBodySchema.safeParse(json);
  if (!body.success)
    return apiError(
      422,
      "validation_failed",
      `Send { dryRun, tab: { gid, name, rows } } with at most ${MAX_TAB_ROWS} rows.`,
    );
  if (!body.data.dryRun)
    return apiError(
      409,
      "apply_not_enabled",
      "Only a dry run (dryRun: true) is available for now.",
    );

  try {
    return Response.json(await dryRunTab(body.data));
  } catch (err) {
    // The message can carry a row's text through the database driver.
    console.error("[signups sync] failed", (err as { code?: string }).code);
    return apiError(500, "sync_failed", "The sync failed. Try again.");
  }
}
