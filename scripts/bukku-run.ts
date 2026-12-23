// Sends new payments to the finance (Bukku) webhook, once each. Runs with the
// sales jobs (.github/workflows/sales-jobs.yml, job "bukku"); does nothing until
// BUKKU_WEBHOOK_URL, BUKKU_WEBHOOK_SECRET and BUKKU_SINCE are set.
// Prints counts only: never the address, the secret or a payment.
import { runBukku } from "../lib/payments/bukku.ts";
import { closeDb } from "../lib/sql.ts";

try {
  const r = await runBukku(process.env);
  console.log(`bukku: ${JSON.stringify(r)}`);
  if (r.failed > 0 || r.stuck > 0) process.exitCode = 1;
} catch (e) {
  console.error(`bukku: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
} finally {
  await closeDb();
}
