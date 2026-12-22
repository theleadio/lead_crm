import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  judge,
  problemKey,
  shouldAlert,
  WATCHED,
} from "../scripts/ci/job-watch.mjs";

const now = Date.parse("2026-12-23T12:00:00Z");
const run = (conclusion: string, at: string, status = "completed") => ({
  status,
  conclusion,
  updated_at: at,
});

test("a recent good run is fine", () => {
  assert.equal(
    judge("a.yml", 3, [run("success", "2026-12-23T11:00:00Z")], now),
    null,
  );
});
test("a good run that is too old is reported", () => {
  assert.match(
    String(judge("a.yml", 3, [run("success", "2026-12-23T07:00:00Z")], now)),
    /5\.0 h ago/,
  );
});
test("a failed latest run is reported even if recent", () => {
  assert.match(
    String(
      judge(
        "a.yml",
        3,
        [
          run("failure", "2026-12-23T11:50:00Z"),
          run("success", "2026-12-23T11:00:00Z"),
        ],
        now,
      ),
    ),
    /last run failure/,
  );
});
test("cancelled and still-running runs are ignored", () => {
  const runs = [
    run("", "2026-12-23T11:59:00Z", "in_progress"),
    run("cancelled", "2026-12-23T11:58:00Z"),
    run("success", "2026-12-23T11:30:00Z"),
  ];
  assert.equal(judge("a.yml", 3, runs, now), null);
});
test("no runs at all is reported", () => {
  assert.match(String(judge("a.yml", 3, [], now)), /no finished run/);
});
test("the workflow runs hourly and watches the four jobs", () => {
  const yml = readFileSync(".github/workflows/job-watch.yml", "utf8");
  assert.match(yml, /cron: "17 \* \* \* \*"/);
  assert.deepEqual(WATCHED.map((w: { file: string }) => w.file).sort(), [
    "daily-sync.yml",
    "sales-jobs.yml",
    "stripe-charges-nightly.yml",
    "wati.yml",
  ]);
});

test("the same late job does not alert every hour, only when the problems change", () => {
  const at = (h: number) => Date.parse(`2026-12-23T${h}:17:00Z`);
  const a = ["sales-jobs.yml: last good run 4.0 h ago (limit 3 h)"];
  const later = ["sales-jobs.yml: last good run 5.1 h ago (limit 3 h)"];
  const key = problemKey(a, at(12));
  assert.equal(shouldAlert(a, null, at(12)), true, "first sight alerts");
  assert.equal(
    shouldAlert(later, key, at(13)),
    false,
    "same problem, later: quiet",
  );
  const more = [...later, "wati.yml: last run failure"];
  assert.equal(shouldAlert(more, key, at(14)), true, "a new problem alerts");
  assert.equal(
    shouldAlert(later, key, Date.parse("2026-12-24T12:17:00Z")),
    true,
    "still there next day: one reminder",
  );
  assert.equal(shouldAlert([], key, at(15)), false, "no problems: no alert");
});
