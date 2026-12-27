// WhatsApp history from WATI into the inbox, for people already in the CRM
// (cutover plan WP5). Rules: lib/wati/history.ts.
//
//   npm run wati:history                     dry run: counts, rolled back
//   npm run wati:history -- --apply          write
//   npm run wati:history -- --days 7         only chats updated in the last 7 days
//                                            (for a nightly delta)
//   npm run wati:history -- --apply --from <ISO> --to <ISO>
//                                            the same window, written: chat
//                                            history only (marked imported),
//                                            slow, stops at a repeated 429;
//                                            prints table totals before/after
//   npm run wati:history -- --count --from 2026-12-02T10:00:00Z --to 2026-12-10T00:00:00Z
//                                            recovery count for a gap: reads
//                                            only (READ ONLY transaction,
//                                            nothing saved), totals only
//
// Needs DATABASE_URL, WATI_API_HOST (host only) and WATI_API_TOKEN, and
// migration 020. Reads WATI only. A full read is one request per chat
// (several thousand): about half an hour. Prints counts only, never a
// message or a number: Actions logs can be public.
import { watiReader } from "../lib/wati/api.ts";
import { importWatiHistory } from "../lib/wati/history.ts";
import { closeDb, db, withTransaction } from "../lib/sql.ts";

const apply = process.argv.includes("--apply");
const daysAt = process.argv.indexOf("--days");
const days = daysAt > 0 ? Number(process.argv[daysAt + 1]) : undefined;
const arg = (n: string) => {
  const i = process.argv.indexOf(n);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const countOnly = process.argv.includes("--count");
const from = arg("--from") ? new Date(arg("--from")!) : undefined;
const to = arg("--to") ? new Date(arg("--to")!) : undefined;
const window =
  from && to && !isNaN(+from) && !isNaN(+to) && from < to
    ? { from, to }
    : undefined;
const host = process.env.WATI_API_HOST;
const token = process.env.WATI_API_TOKEN;
if (
  !process.env.DATABASE_URL ||
  !host ||
  !token ||
  (days !== undefined && !(days > 0)) ||
  (countOnly && (!window || apply)) ||
  (!countOnly && !apply && (from || to)) ||
  (apply && (from || to) && !window)
) {
  console.error(
    "usage: DATABASE_URL, WATI_API_HOST and WATI_API_TOKEN must be set; --days needs a positive number; --count needs --from and --to (and never --apply); a window needs both, from before to",
  );
  process.exit(1);
}

// Totals of the tables an import must never touch, plus the chat history
// (counts only). Printed before and after a window run, so the log shows that
// only messages (and, for people with no chat yet, chats) were added.
async function totals(): Promise<Record<string, number>> {
  const sql = db();
  const n = async (q: Promise<Record<string, unknown>[]>) =>
    Number((await q)[0].n);
  return {
    enquiry: await n(sql`SELECT count(*) AS n FROM enquiry`),
    deal: await n(sql`SELECT count(*) AS n FROM deal`),
    task: await n(sql`SELECT count(*) AS n FROM task`),
    integration_event: await n(
      sql`SELECT count(*) AS n FROM integration_event`,
    ),
    conversation: await n(sql`SELECT count(*) AS n FROM conversation`),
    message: await n(sql`SELECT count(*) AS n FROM conversation_message`),
    imported_in_window: window
      ? await n(sql`SELECT count(*) AS n FROM conversation_message
                    WHERE imported AND sent_at BETWEEN ${window.from} AND ${window.to}`)
      : 0,
  };
}

// Rows created since the run began for the people whose chats got imported
// messages: separates "the import caused it" from "a customer wrote meanwhile"
// (whole-table totals move with live traffic). Expected: all 0.
async function newRowsForImported(
  since: Date,
): Promise<Record<string, number>> {
  const sql = db();
  const people = sql`SELECT DISTINCT person_id FROM conversation_message
                     WHERE imported AND sent_at BETWEEN ${window!.from} AND ${window!.to}`;
  const n = async (q: Promise<Record<string, unknown>[]>) =>
    Number((await q)[0].n);
  return {
    enquiry_new_for_imported: await n(sql`SELECT count(*) AS n FROM enquiry
      WHERE created_at >= ${since} AND person_id IN (${people})`),
    deal_new_for_imported: await n(sql`SELECT count(*) AS n FROM deal
      WHERE created_at >= ${since} AND person_id IN (${people})`),
    task_new_for_imported: await n(sql`SELECT count(*) AS n FROM task
      WHERE created_at >= ${since} AND person_id IN (${people})`),
  };
}

class DryRun extends Error {}
let stats: Record<string, number> = {};
let before: Record<string, number> | null = null;
let after: Record<string, number> | null = null;
try {
  const run = async () => {
    // First statement of the transaction: the database itself then refuses
    // any write, whatever the code does.
    if (countOnly) await db()`SET TRANSACTION READ ONLY`;
    if (window) before = await totals();
    const startedAt = new Date();
    stats = await importWatiHistory(
      // A count for a gap shares WATI with staff replies and pictures: slow
      // (about 1.5 requests a second) and stop at the first repeated 429.
      watiReader(
        window
          ? { host, token, pauseMs: 700, busyRetries: 1, busyWaitMs: 20_000 }
          : { host, token },
      ),
      {
        days,
        window,
        readOnly: countOnly,
      },
    );
    if (window)
      after = { ...(await totals()), ...(await newRowsForImported(startedAt)) };
    if (!apply) throw new DryRun();
  };
  // A dry run does the whole thing inside one transaction and rolls it back;
  // --apply commits chat by chat, so an interrupted run keeps what it did.
  if (apply) await run();
  else await withTransaction(run);
} catch (e) {
  if (!(e instanceof DryRun)) {
    console.error(
      `wati history: ${e instanceof Error ? e.message : String(e)}`,
    );
    process.exitCode = 1;
  }
} finally {
  await closeDb();
}
if (before)
  console.log(`wati history: totals before ${JSON.stringify(before)}`);
if (after) console.log(`wati history: totals after ${JSON.stringify(after)}`);
console.log(
  `wati history: ${process.exitCode ? "failed" : apply ? "applied" : countOnly ? "count only (read only, nothing saved)" : "dry run (rolled back)"} ${JSON.stringify(stats)}`,
);
