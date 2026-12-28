// Starts the 5-minute background workflows (wati, sales-jobs) from an open,
// signed-in CRM page. GitHub's own schedule runs them hours late, so the page
// pings /api/jobs/tick every few minutes and, when a job is overdue, this
// asks GitHub to start the EXISTING workflow (workflow_dispatch). The jobs
// themselves still run on GitHub with their own database connections, never
// inside the Netlify function, so the web instance's single connection
// (lib/sql.ts, PR 224) is used for one short query.
//
// Off until JOB_TICK_GITHUB_TOKEN is set: a fine-grained GitHub token for the
// repository with "Actions: Read and write". The token stays on the server.
// The GitHub schedule stays as the backup for when nobody has the CRM open.
import { db } from "../sql.ts";

export const JOB_WORKFLOWS = {
  wati: "wati.yml",
  "sales-jobs": "sales-jobs.yml",
} as const;
export type JobName = keyof typeof JOB_WORKFLOWS;

// Started when a person schedules a post (startSocialJob), never by the tick.
const SOCIAL_WORKFLOW = "social.yml";

// A job counts as overdue after this long. The workflows' own concurrency
// group keeps a slow run from being overlapped by the next one.
export const GAP_MINUTES = 5;

export type TickEnv = Record<string, string | undefined>;

export function tokenOf(env: TickEnv): string | null {
  const t = env.JOB_TICK_GITHUB_TOKEN?.trim();
  return t ? t : null;
}

export const tickEnabled = (env: TickEnv): boolean => tokenOf(env) !== null;

// Takes the job's turn: true for exactly one caller per gap, however many tabs
// or server instances ask at once (one UPDATE decides). A job not listed in
// job_tick, or a missing table, means nobody may start it.
export async function claimJob(
  name: JobName,
  gapMinutes = GAP_MINUTES,
): Promise<boolean> {
  const rows = await db()`
    UPDATE job_tick SET started_at = now()
    WHERE name = ${name}
      AND started_at < now() - make_interval(mins => ${gapMinutes})
    RETURNING name`;
  return rows.length === 1;
}

// A failed dispatch frees the job to try again in a minute, not after a full gap.
export async function relaxClaim(
  name: JobName,
  gapMinutes = GAP_MINUTES,
): Promise<void> {
  await db()`
    UPDATE job_tick
    SET started_at = now() - make_interval(mins => ${Math.max(gapMinutes - 1, 0)})
    WHERE name = ${name}`;
}

export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string },
) => Promise<{ status: number }>;

export async function dispatchWorkflow(
  name: JobName | "social",
  token: string,
  repo: string,
  fetchFn: FetchLike,
): Promise<boolean> {
  const res = await fetchFn(
    `https://api.github.com/repos/${repo}/actions/workflows/${name === "social" ? SOCIAL_WORKFLOW : JOB_WORKFLOWS[name]}/dispatches`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "Content-Type": "application/json",
        "User-Agent": "lead-crm-job-tick",
      },
      body: JSON.stringify({ ref: "main" }),
    },
  );
  return res.status === 204;
}

export type TickResult = {
  enabled: boolean;
  started: JobName[];
  failed: JobName[];
};

// Counts only: no token, name or response body is ever returned or logged.
export async function runTick(
  env: TickEnv,
  fetchFn: FetchLike = (u, i) => fetch(u, i),
): Promise<TickResult> {
  const token = tokenOf(env);
  const out: TickResult = { enabled: token !== null, started: [], failed: [] };
  if (!token) return out;
  const repo = env.JOB_TICK_REPO?.trim() || "theleadio/lead_crm";
  for (const name of Object.keys(JOB_WORKFLOWS) as JobName[]) {
    if (!(await claimJob(name))) continue;
    let ok = false;
    try {
      ok = await dispatchWorkflow(name, token, repo, fetchFn);
    } catch {
      ok = false;
    }
    if (ok) out.started.push(name);
    else {
      out.failed.push(name);
      await relaxClaim(name);
    }
  }
  return out;
}

// Starts the social posting job after a person schedules or retries a post, so
// one due soon doesn't wait for GitHub's late schedule. Without the token, or
// if GitHub refuses, nothing is lost: the schedule still picks the post up.
export async function startSocialJob(
  env: TickEnv,
  fetchFn: FetchLike = (u, i) =>
    fetch(u, { ...i, signal: AbortSignal.timeout(5000) }),
): Promise<boolean> {
  const token = tokenOf(env);
  if (!token) return false;
  const repo = env.JOB_TICK_REPO?.trim() || "theleadio/lead_crm";
  try {
    return await dispatchWorkflow("social", token, repo, fetchFn);
  } catch {
    return false;
  }
}

// A POST from another site must not start anything: when the browser sends an
// Origin, it has to be this site's own.
export function sameOrigin(
  origin: string | null,
  host: string | null,
): boolean {
  if (!origin) return true;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
