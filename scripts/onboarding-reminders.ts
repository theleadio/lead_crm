// The class onboarding reminder (lib/classes/onboarding.ts, sendReminders),
// for classes where staff switched it on. Run by the email job of
// .github/workflows/sales-jobs.yml. Needs DATABASE_URL, RESEND_API_KEY and
// EMAIL_FROM. Prints counts only.
import { sendReminders } from "../lib/classes/onboarding.ts";
import { closeDb } from "../lib/sql.ts";

try {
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
