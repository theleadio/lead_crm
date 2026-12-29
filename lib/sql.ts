import { AsyncLocalStorage } from "node:async_hooks";
import postgres from "postgres";

// ponytail: plain parameterised SQL against Shawn's schema (lib/db/migrations)
// until he picks Prisma/Drizzle (spec §2). Only /lib services import this —
// never screens (spec §2, §3 layering). Tagged templates are parameterised,
// so no string-built SQL (spec §14).

type Sql = postgres.Sql;

const globalForSql = globalThis as unknown as { __leadSql?: Sql };

// The transaction pooler (6543) allows hundreds of clients, so a serverless
// function may use a few: with one, every Promise.all on a page (the ads
// report fires thirteen reads) ran one query at a time. The session pooler
// stays at one.
//
// A background job (GitHub Actions) is not serverless, so it gets five, which
// is too many when six jobs and the live app share the session pooler's 15.
// DB_POOL_MAX lowers it per job (a whole number of 1 or more; anything else is
// ignored). A job that uses outsideTransaction() needs at least 2.
export function poolSize(url: string, serverless: boolean): number {
  if (!serverless) {
    const cap = Number(process.env.DB_POOL_MAX);
    return Number.isInteger(cap) && cap >= 1 ? cap : 5;
  }
  return url.includes(":6543") ? 4 : 1;
}

// Is this process the live web app (or a serverless function)? Netlify's
// docs say the AWS Lambda variables are only set in "Lambda compatibility
// mode", so AWS_LAMBDA_FUNCTION_NAME alone cannot be relied on: without it the
// web app would take the job default of five connections per instance, and a
// few instances fill the session pooler's 15 (22 Dec 2026 outage). Next sets
// NEXT_RUNTIME in every server process, and the jobs run outside Next, so
// "Next in production" also counts as serverless. `next dev` is left alone.
export function isServerless(env: NodeJS.ProcessEnv = process.env): boolean {
  return (
    Boolean(env.AWS_LAMBDA_FUNCTION_NAME) ||
    (Boolean(env.NEXT_RUNTIME) && env.NODE_ENV === "production")
  );
}

// Idle wait before a connection is closed. In a serverless function the
// instance is frozen the moment its response is sent, and a frozen timer never
// fires: with 20 s, idle connections stayed open for minutes on frozen
// instances and filled the pooler (22 Dec 2026: 15 of 15 idle, one for six
// minutes). 0.2 s closes the connection right after the last query of a
// request, while the instance is still awake; the next request reconnects.
// A long-running job or a local server keeps the 20 s wait.
export function idleTimeout(serverless: boolean): number {
  return serverless ? 0.2 : 20;
}

function root(): Sql {
  if (!globalForSql.__leadSql) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    // Cached on globalThis so dev hot-reload doesn't open a new pool each time.
    const serverless = isServerless();
    const max = poolSize(url, serverless);
    const idle = idleTimeout(serverless);
    // One line per new instance, so the function log shows what a live
    // instance really uses (no URL, no secrets).
    console.info(`db pool: max ${max}, idle_timeout ${idle}s`);
    globalForSql.__leadSql = postgres(url, {
      // Production stays on TLS; a local Postgres opts out with ?sslmode=disable.
      ssl: url.includes("sslmode=disable") ? false : "require",
      // Supabase's session pooler caps clients at its pool size (15 on Free),
      // shared by every server. A serverless function (Netlify runs on
      // Lambda) gets one connection, and idle ones are released, so warm
      // functions don't hold the pool: "max clients reached in session mode".
      max,
      idle_timeout: idle,
      // "already exists, skipping" notices from IF NOT EXISTS are noise.
      onnotice: () => {},
      // Supabase's pooler (port 6543, transaction mode) drops prepared
      // statements between queries: Postgres 26000, "prepared statement ...
      // does not exist", from routine FetchPreparedStatement. Parallel reads
      // hit it hardest — the ads report fires eight at once and spent 104
      // seconds retrying before this was set.
      prepare: !url.includes(":6543"),
    });
  }
  return globalForSql.__leadSql;
}

const txStore = new AsyncLocalStorage<postgres.TransactionSql>();

// The current transaction if one is open, else the pool.
export function db(): Sql {
  return (txStore.getStore() as unknown as Sql) ?? root();
}

// Runs fn on the pool, outside any open transaction, so what it writes
// commits on its own (with its own withTransaction). For a record that must
// survive whatever the caller's transaction does next, such as a WhatsApp
// send saved before WATI is called (lib/wati/sender.ts). Needs a second
// connection: not for a one-connection (Lambda) pool.
export function outsideTransaction<T>(fn: () => Promise<T>): Promise<T> {
  return txStore.exit(fn);
}

const commitStore = new AsyncLocalStorage<(() => Promise<unknown>)[]>();

// For work that must not happen for a change that isn't saved, such as an
// email. Inside a transaction: holds fn until it commits (dropped on rollback)
// and returns true. Outside one: returns false, and the caller just goes on.
export function afterCommit(fn: () => Promise<unknown>): boolean {
  const queue = txStore.getStore() && commitStore.getStore();
  queue?.push(fn);
  return Boolean(txStore.getStore());
}

// Spec §7 Transactions: check + write in one transaction. A nested call joins
// the open transaction through a SAVEPOINT rather than running inside it bare:
// Postgres aborts a whole transaction on any failed statement, so a service
// that catches a database error — migration 008's unique index on a proof
// file, say (§9.12) — would otherwise leave the outer transaction unusable and
// the caught refusal would surface as a different error further on. Rolling
// back to the savepoint keeps the outer work alive, which is what lets a
// service answer "already recorded" and carry on.
export async function withTransaction<T>(fn: () => Promise<T>): Promise<T> {
  const open = txStore.getStore();
  if (open) return (await open.savepoint((sp) => txStore.run(sp, fn))) as T;
  const queue: (() => Promise<unknown>)[] = [];
  const result = (await root().begin((tx) =>
    txStore.run(tx, () => commitStore.run(queue, fn)),
  )) as T;
  for (const later of queue) await later();
  return result;
}

class Rollback extends Error {}

// Tests: run fn inside a transaction that is always rolled back.
export async function rollbackAfter(fn: () => Promise<void>): Promise<void> {
  try {
    await root().begin(async (tx) => {
      await txStore.run(tx, fn);
      throw new Rollback();
    });
  } catch (err) {
    if (!(err instanceof Rollback)) throw err;
  }
}

export async function closeDb(): Promise<void> {
  await globalForSql.__leadSql?.end();
  globalForSql.__leadSql = undefined;
}
