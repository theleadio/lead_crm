import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  judge,
  WATCHED,
  activeWatched,
  decide,
  keyOf,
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
test("the workflow runs hourly and watches the five jobs", () => {
  const yml = readFileSync(".github/workflows/job-watch.yml", "utf8");
  assert.match(yml, /cron: "17 \* \* \* \*"/);
  assert.deepEqual(WATCHED.map((w: { file: string }) => w.file).sort(), [
    "daily-sync.yml",
    "sales-jobs.yml",
    "salesprocess-orders.yml",
    "stripe-charges-nightly.yml",
    "wati.yml",
  ]);
});

const H = 3600000;
test("a new problem fails the run", () => {
  assert.equal(
    decide(["a.yml: last run failure"], [], now - H, now).fail,
    true,
  );
});
test("the same problem is only a warning within a day", () => {
  const p = ["a.yml: last good run 5.0 h ago (limit 3 h)"];
  assert.equal(decide(p, [keyOf(p[0])], now - 2 * H, now).fail, false);
  const later = ["a.yml: last good run 9.0 h ago (limit 3 h)"];
  assert.equal(decide(later, [keyOf(p[0])], now - 2 * H, now).fail, false);
});
test("the same problem reminds once after a day", () => {
  const p = ["a.yml: last good run 5.0 h ago (limit 3 h)"];
  assert.equal(decide(p, [keyOf(p[0])], now - 25 * H, now).fail, true);
});
test("a different job going wrong is new", () => {
  assert.equal(
    decide(
      ["a.yml: last run failure", "b.yml: last run failure"],
      ["a.yml:failed"],
      now - H,
      now,
    ).fail,
    true,
  );
});
test("unreadable history is treated as new, and no problem never fails", () => {
  assert.equal(
    decide(["a.yml: last run failure"], null, now - H, now).fail,
    true,
  );
  assert.equal(decide([], [], null, now).fail, false);
});

test("the late limit allows for GitHub's real delays but a failure still alerts", () => {
  const limit = (f: string) =>
    (WATCHED as { file: string; maxHours: number }[]).find((w) => w.file === f)!
      .maxHours;
  assert.equal(limit("sales-jobs.yml"), 12);
  assert.equal(limit("wati.yml"), 12);
  // 7 hours late (seen on 30 Dec): no alarm. A failed run: alarm at once.
  assert.equal(
    judge("sales-jobs.yml", 12, [run("success", "2026-12-23T05:00:00Z")], now),
    null,
  );
  assert.match(
    String(
      judge(
        "sales-jobs.yml",
        12,
        [run("failure", "2026-12-23T11:55:00Z")],
        now,
      ),
    ),
    /last run failure/,
  );
});
test("salesprocess-orders is not watched after it stops itself on 1 Jan", () => {
  const names = (t: string) =>
    activeWatched(Date.parse(t)).map((w: { file: string }) => w.file);
  assert.ok(names("2026-12-31T12:00:00Z").includes("salesprocess-orders.yml"));
  assert.ok(!names("2026-12-31T19:30:00Z").includes("salesprocess-orders.yml"));
  assert.ok(names("2027-01-02T00:00:00Z").includes("daily-sync.yml"));
});
