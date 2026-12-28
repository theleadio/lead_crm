// The social planner's job: post what is due on the Facebook Page and
// Instagram, wait for anything due in the next 5 hours, and read likes and
// comments. Run by .github/workflows/social.yml.
//
//   npm run sales:social-run
//
// Needs DATABASE_URL and META_SYSTEM_USER_TOKEN (lib/sales/social/connect.ts).
// Without a token nothing is posted and due posts wait. Prints counts only.
import { connectSocial } from "../../lib/sales/social/connect.ts";
import { nextDue, processSocialQueue } from "../../lib/sales/social/social.ts";
import { refreshStats } from "../../lib/sales/social/stats.ts";
import { closeDb } from "../../lib/sales/sql.ts";

const MINUTE = 60_000;
const WAIT_MS = 5 * 60 * MINUTE;
// While waiting it looks again this often: posts get added, moved and deleted.
const LOOK_MS = 5 * MINUTE;

try {
  const accounts = await connectSocial();
  if (!accounts) console.log("social: Meta not configured, nothing posted");
  else {
    if (!accounts.instagram)
      console.log("social: no Instagram account linked to the Page");
    const until = new Date(Date.now() + WAIT_MS);
    console.log(
      `social: ${JSON.stringify(await processSocialQueue(accounts))}`,
    );
    console.log(`stats: ${JSON.stringify(await refreshStats(accounts))}`);
    for (;;) {
      const at = await nextDue(accounts, until);
      if (!at) break;
      const left = at.getTime() - Date.now();
      // In the past: a post Meta was too busy for. Give it a rest first.
      const wait = left > 0 ? Math.min(left + 1000, LOOK_MS) : LOOK_MS;
      await closeDb();
      await new Promise((r) => setTimeout(r, wait));
      const r = await processSocialQueue(accounts);
      if (r.posted || r.failed || r.retrying)
        console.log(`social: ${JSON.stringify(r)}`);
    }
  }
} catch (e) {
  // The message only: Actions logs may be public.
  console.error(`social: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
} finally {
  await closeDb();
}
