// Fails when a scheduled CRM job has not finished in time, or its last run
// failed. A failed run makes GitHub email the people watching Actions, so this
// is the alert. Uses only the built-in GITHUB_TOKEN (read on Actions).
// Prints workflow names and ages only, never data.
//
// GitHub starts "every 5 minutes" schedules only a few times a day (23-30 Dec
// 2026: sales-jobs and wati ran about 4 times a day, gaps of up to 7 hours), so
// a 3 hour limit alarmed about 11 times a week with nothing wrong. 12 hours
// still catches a job that has really stopped, and a FAILED latest run is
// reported at once whatever the limit. `until`: the job stops by itself then,
// so it is no longer watched (SalesProcess closes 31 Dec 2026; its hourly
// import ends after the 02:50 MYT run on 1 Jan 2027 = 18:50Z on 31 Dec).
export const WATCHED = [
  { file: "sales-jobs.yml", maxHours: 12 },
  { file: "wati.yml", maxHours: 12 },
  { file: "stripe-charges-nightly.yml", maxHours: 30 },
  { file: "daily-sync.yml", maxHours: 30 },
  {
    file: "salesprocess-orders.yml",
    maxHours: 4,
    until: "2026-12-31T19:00:00Z",
  },
];

export function activeWatched(now = Date.now(), list = WATCHED) {
  return list.filter((w) => !w.until || now < Date.parse(w.until));
}

// runs: newest first, as the GitHub API returns them.
export function judge(file, maxHours, runs, now = Date.now()) {
  const done = runs.filter(
    (r) =>
      r.status === "completed" &&
      r.conclusion !== "cancelled" &&
      r.conclusion !== "skipped",
  );
  if (!done.length) return `${file}: no finished run found`;
  const last = done[0];
  if (last.conclusion !== "success")
    return `${file}: last run ${last.conclusion}`;
  const ageH = (now - new Date(last.updated_at).getTime()) / 3600000;
  if (ageH > maxHours)
    return `${file}: last good run ${ageH.toFixed(1)} h ago (limit ${maxHours} h)`;
  return null;
}

// Which problem it is, ignoring ages, so a late job does not look "new" each hour.
export function keyOf(msg) {
  const file = msg.split(":")[0];
  if (msg.includes("last run ")) return `${file}:failed`;
  if (msg.includes("last good run")) return `${file}:late`;
  if (msg.includes("no finished run")) return `${file}:none`;
  return `${file}:api`;
}

// One message per NEW problem, and at most one reminder a day. prevKeys = the
// problems the previous run reported (null when unreadable: then say so).
// lastFailureAt = when a run of this workflow last failed (ms), or null.
export function decide(problems, prevKeys, lastFailureAt, now = Date.now()) {
  if (!problems.length) return { fail: false };
  const fresh =
    prevKeys === null || problems.some((p) => !prevKeys.includes(keyOf(p)));
  const reminder =
    lastFailureAt === null || now - lastFailureAt >= 24 * 3600000;
  return { fail: fresh || reminder, fresh };
}

async function gh(path) {
  const res = await fetch(`https://api.github.com${path}`, {
    headers: {
      authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      accept: "application/vnd.github+json",
    },
  });
  return res.ok ? res.json() : null;
}

// The previous finished run's reported problems, read from its annotations.
async function previous(repo) {
  const runs = await gh(
    `/repos/${repo}/actions/workflows/job-watch.yml/runs?per_page=30&status=completed`,
  );
  if (!runs) return { keys: null, lastFailureAt: null };
  const list = runs.workflow_runs.filter(
    (r) => String(r.id) !== process.env.GITHUB_RUN_ID,
  );
  const lf = list.find((r) => r.conclusion === "failure");
  const lastFailureAt = lf ? new Date(lf.updated_at).getTime() : null;
  if (!list.length) return { keys: [], lastFailureAt };
  const jobs = await gh(`/repos/${repo}/actions/runs/${list[0].id}/jobs`);
  const job = jobs?.jobs?.[0];
  if (!job) return { keys: null, lastFailureAt };
  const ann = await gh(`/repos/${repo}/check-runs/${job.id}/annotations`);
  if (!ann) return { keys: null, lastFailureAt };
  return { keys: ann.map((a) => keyOf(a.message)), lastFailureAt };
}

async function main() {
  const repo = process.env.GITHUB_REPOSITORY;
  const token = process.env.GITHUB_TOKEN;
  const problems = [];
  for (const { file, maxHours } of activeWatched()) {
    const res = await fetch(
      `https://api.github.com/repos/${repo}/actions/workflows/${file}/runs?per_page=10`,
      {
        headers: {
          authorization: `Bearer ${token}`,
          accept: "application/vnd.github+json",
        },
      },
    );
    if (!res.ok) {
      problems.push(`${file}: GitHub answered ${res.status}`);
      continue;
    }
    const { workflow_runs } = await res.json();
    const p = judge(file, maxHours, workflow_runs);
    if (p) problems.push(p);
  }
  if (!problems.length) {
    console.log("All watched jobs are on time.");
    return;
  }
  const { keys, lastFailureAt } = await previous(repo);
  const d = decide(problems, keys, lastFailureAt);
  // The annotation is how the next run knows what was already reported.
  for (const p of problems)
    console.log(`::${d.fail ? "error" : "warning"}::${p}`);
  if (d.fail) process.exit(1);
  console.log(
    "Known problem, already reported; next reminder within 24 hours.",
  );
}
if (import.meta.url === `file://${process.argv[1]}`) main();
