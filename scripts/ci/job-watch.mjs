// Fails when a scheduled CRM job has not finished in time, or its last run
// failed. A failed run makes GitHub email the people watching Actions, so this
// is the alert. Uses only the built-in GITHUB_TOKEN (read on Actions).
// Prints workflow names and ages only, never data.
export const WATCHED = [
  { file: "sales-jobs.yml", maxHours: 3 },
  { file: "wati.yml", maxHours: 3 },
  { file: "stripe-charges-nightly.yml", maxHours: 30 },
  { file: "daily-sync.yml", maxHours: 30 },
];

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

// One alert per problem, not one per hour. The key names the problems without
// their changing numbers (ages) and adds the UTC day, so the same problems
// alert again at most once a day. Every run prints the key; the next run reads
// it from the previous run's log and stays green when the key is unchanged.
export function problemKey(problems, now = Date.now()) {
  const day = new Date(now).toISOString().slice(0, 10);
  const names = problems
    .map((p) =>
      p
        .replace(/[0-9.]+ h ago \(limit [0-9]+ h\)/, "too late")
        .replace(/GitHub answered [0-9]+/, "GitHub error"),
    )
    .sort()
    .join(" | ");
  return `${day} ${names}`.replace(/\s+/g, "_");
}

// previousKey: the key the previous completed run printed, or null.
export function shouldAlert(problems, previousKey, now = Date.now()) {
  if (!problems.length) return false;
  return problemKey(problems, now) !== previousKey;
}

async function previousKeyFromLogs(repo, token, runId) {
  const h = {
    authorization: `Bearer ${token}`,
    accept: "application/vnd.github+json",
  };
  try {
    const r = await fetch(
      `https://api.github.com/repos/${repo}/actions/workflows/job-watch.yml/runs?per_page=5&status=completed`,
      { headers: h },
    );
    if (!r.ok) return null;
    const prev = (await r.json()).workflow_runs.find(
      (x) => String(x.id) !== String(runId),
    );
    if (!prev) return null;
    const jobs = await (
      await fetch(
        `https://api.github.com/repos/${repo}/actions/runs/${prev.id}/jobs`,
        { headers: h },
      )
    ).json();
    const id = jobs.jobs?.[0]?.id;
    if (!id) return null;
    const log = await fetch(
      `https://api.github.com/repos/${repo}/actions/jobs/${id}/logs`,
      { headers: h },
    );
    if (!log.ok) return null;
    const m = (await log.text()).match(/PROBLEMS-KEY: (\S+)/);
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

async function main() {
  const repo = process.env.GITHUB_REPOSITORY;
  const token = process.env.GITHUB_TOKEN;
  const problems = [];
  for (const { file, maxHours } of WATCHED) {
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
  if (problems.length) {
    const key = problemKey(problems);
    console.log(`PROBLEMS-KEY: ${key}`);
    console.error(problems.join("\n"));
    const prev = await previousKeyFromLogs(
      repo,
      token,
      process.env.GITHUB_RUN_ID,
    );
    if (!shouldAlert(problems, prev)) {
      console.log(
        "Same problems as the previous run: alert already sent, staying green.",
      );
      return;
    }
    process.exit(1);
  }
  console.log("All watched jobs are on time.");
}
if (import.meta.url === `file://${process.argv[1]}`) main();
