// Tries again every Meta lead the webhook couldn't save yet (Graph API
// down, token expired, …), after its wait. Runs every 5 minutes from
// .github/workflows/schedule.yml.
//
//   npm run meta:run
//
// Needs DATABASE_URL and META_PAGE_ACCESS_TOKEN (META_GRAPH_VERSION and
// META_POLL_SINCE optional). Prints counts only, never a lead's answers.
import {
  metaDepsFromEnv,
  POLL_DEFAULT_HOURS,
  pollMetaForms,
  runMetaQueue,
} from "../../lib/sales/meta/webhook.ts";
import { closeDb } from "../../lib/sales/sql.ts";

try {
  const deps = metaDepsFromEnv();
  if (!deps) {
    console.error("meta: META_PAGE_ACCESS_TOKEN is not set");
    process.exitCode = 1;
  } else {
    // Ask Meta for the registered forms' recent leads first (no webhook
    // needed). META_POLL_SINCE (ISO date) widens the window after an outage.
    const override = Date.parse(process.env.META_POLL_SINCE ?? "");
    const since = Number.isFinite(override)
      ? new Date(override)
      : new Date(Date.now() - POLL_DEFAULT_HOURS * 3_600_000);
    const polled = await pollMetaForms(deps, since);
    console.log(`meta poll: ${JSON.stringify(polled)}`);
    if (polled.errors > 0) process.exitCode = 1;
    const r = await runMetaQueue(deps);
    console.log(`meta: ${JSON.stringify(r)}`);
    // Red only for a lead that ran out of tries (marketing have a task).
    if (r.lost > 0) process.exitCode = 1;
  }
} catch (e) {
  // The message only: a database error's detail can hold an email or phone,
  // and Actions logs may be public.
  console.error(`meta: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
} finally {
  await closeDb();
}
