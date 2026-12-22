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
  const done = runs.filter((r) => r.status === "completed" && r.conclusion !== "cancelled" && r.conclusion !== "skipped");
  if (!done.length) return `${file}: no finished run found`;
  const last = done[0];
  if (last.conclusion !== "success") return `${file}: last run ${last.conclusion}`;
  const ageH = (now - new Date(last.updated_at).getTime()) / 3600000;
  if (ageH > maxHours) return `${file}: last good run ${ageH.toFixed(1)} h ago (limit ${maxHours} h)`;
  return null;
}

async function main() {
  const repo = process.env.GITHUB_REPOSITORY;
  const token = process.env.GITHUB_TOKEN;
  const problems = [];
  for (const { file, maxHours } of WATCHED) {
    const res = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/${file}/runs?per_page=10`, {
      headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" },
    });
    if (!res.ok) { problems.push(`${file}: GitHub answered ${res.status}`); continue; }
    const { workflow_runs } = await res.json();
    const p = judge(file, maxHours, workflow_runs);
    if (p) problems.push(p);
  }
  if (problems.length) { console.error(problems.join("\n")); process.exit(1); }
  console.log("All watched jobs are on time.");
}
if (import.meta.url === `file://${process.argv[1]}`) main();
