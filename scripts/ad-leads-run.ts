// Opens a deal for each new ad lead and runs the 24 h / 48 h follow-up clock
// (lib/deals/ad-leads.ts). Runs every 5 minutes from .github/workflows/wati.yml.
//
//   npm run ad-leads:run
//
// Needs DATABASE_URL and AD_LEADS_SINCE (an ISO date: ad touches before it are
// ignored; unset, nothing runs). Prints counts only, never a name or number.
import { sweepAdLeads } from "../lib/deals/ad-leads.ts";
import { closeDb } from "../lib/sql.ts";

try {
  console.log(`ad-leads: ${JSON.stringify(await sweepAdLeads())}`);
} catch (e) {
  console.error(`ad-leads: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
} finally {
  await closeDb();
}
