// The automatic class onboarding emails (lib/classes/onboarding.ts,
// sendAutomatic and sendReminders), for classes where they are switched on. Run by the email job of
// .github/workflows/sales-jobs.yml. Needs DATABASE_URL, RESEND_API_KEY and
// EMAIL_FROM. Prints counts only.
import {
  sendAutomatic,
  sendConfirmations,
  sendReminders,
} from "../lib/classes/onboarding.ts";
import { closeDb } from "../lib/sql.ts";

try {
  console.log(`confirmations: ${JSON.stringify(await sendConfirmations())}`);
  console.log(`onboarding automatic: ${JSON.stringify(await sendAutomatic())}`);
  console.log(`onboarding reminders: ${JSON.stringify(await sendReminders())}`);
} catch (e) {
  // The message only: a database error's detail can hold an email address.
  console.error(
    `onboarding reminders: ${e instanceof Error ? e.message : String(e)}`,
  );
  process.exitCode = 1;
} finally {
  await closeDb();
}
