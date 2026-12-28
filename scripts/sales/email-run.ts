// One email marketing cycle: queue scheduled campaigns whose time has come,
// then send the queued campaign emails through Resend. Run by
// .github/workflows/sales-jobs.yml: on GitHub's (late) schedule, by hand, or
// started by the database timer (email-timer.sql).
//
//   npm run email:run
//
// Needs DATABASE_URL, RESEND_API_KEY, EMAIL_FROM, APP_BASE_URL (the public
// address of this app, for the unsubscribe link) and EMAIL_UNSUBSCRIBE_SECRET
// (signs those links). Without them nothing is sent. Prints counts only.
import {
  mailConfigFromEnv,
  processEmailQueue,
  queueDueCampaigns,
} from "../../lib/sales/email/marketing.ts";
import { closeDb } from "../../lib/sales/sql.ts";

try {
  const cfg = mailConfigFromEnv();
  if (!cfg) console.log("email: not configured, nothing sent");
  else {
    // Only while sending is set up: a campaign queued with no way to send it
    // would sit in "sending" with its audience frozen.
    const due = await queueDueCampaigns();
    // The whole queue in one run, one batch at a time, so one start sends a
    // campaign. Stops at the first refused batch (so a broken setting fails 100
    // emails, not the whole list), when nothing moves, or before the job's
    // 10-minute limit (the next run carries on with what is still queued).
    const sent = { sent: 0, skipped: 0, failed: 0, finished: 0 };
    const stopAt = Date.now() + 7 * 60 * 1000;
    while (Date.now() < stopAt) {
      const r = await processEmailQueue(cfg, 1);
      sent.sent += r.sent;
      sent.skipped += r.skipped;
      sent.failed += r.failed;
      sent.finished += r.finished;
      if (r.failed || (!r.sent && !r.skipped)) break;
    }
    console.log(`email: ${JSON.stringify({ scheduled: due, ...sent })}`);
  }
} catch (e) {
  // The message only: a database error's detail can hold an email address,
  // and Actions logs may be public.
  console.error(`email: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
} finally {
  await closeDb();
}
