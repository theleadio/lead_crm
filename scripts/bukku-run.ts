// Records new paid payments in Bukku (one billed invoice each, no payment), once. Runs with the
// sales jobs (.github/workflows/sales-jobs.yml, job "bukku"); does nothing until
// the BUKKU_* settings are set (see lib/payments/bukku.ts).
// Prints counts only: never a token, name, IC number or payment.
import { runBukku } from "../lib/payments/bukku.ts";
import { closeDb } from "../lib/sql.ts";

try {
  const r = await runBukku(process.env);
  console.log(`bukku: ${JSON.stringify(r)}`);
  // Red only for a refused invoice or an unknown outcome; held payments are
  // counted for staff, not an error.
  if (r.failed > 0 || r.unknown > 0) process.exitCode = 1;
} catch (e) {
  console.error(`bukku: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
} finally {
  await closeDb();
}
