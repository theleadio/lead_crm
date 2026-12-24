import assert from "node:assert/strict";
import { test } from "node:test";
import {
  changePct,
  daysBetween,
  lastMonths,
  perDay,
  perMonth,
  periodRange,
  previousPeriod,
} from "../lib/reports/ads-overview.ts";

test("periods end today or on a clean boundary", () => {
  assert.deepEqual(periodRange("7d", "2026-12-11"), {
    id: "7d",
    from: "2026-12-05",
    to: "2026-12-11",
  });
  assert.deepEqual(periodRange("30d", "2026-12-11"), {
    id: "30d",
    from: "2026-11-12",
    to: "2026-12-11",
  });
  // 11 Dec 2026 is a Friday: last week is Mon 30 Nov to Sun 6 Dec.
  assert.deepEqual(periodRange("lastweek", "2026-12-11"), {
    id: "lastweek",
    from: "2026-11-30",
    to: "2026-12-06",
  });
  assert.deepEqual(periodRange("month", "2026-12-11"), {
    id: "month",
    from: "2026-12-01",
    to: "2026-12-11",
  });
  assert.deepEqual(periodRange("lastmonth", "2026-01-15"), {
    id: "lastmonth",
    from: "2025-12-01",
    to: "2025-12-31",
  });
  assert.equal(periodRange("nonsense", "2026-12-11").id, "30d");
});

test("the previous period is as long and ends the day before", () => {
  assert.equal(daysBetween("2026-11-12", "2026-12-11"), 30);
  assert.deepEqual(previousPeriod("2026-11-12", "2026-12-11"), {
    from: "2026-10-13",
    to: "2026-11-11",
  });
});

test("per day fills gaps and per month sums", () => {
  const rows = [
    { day: "2026-12-01", value: 5 },
    { day: "2026-12-03", value: 7 },
    { day: "2026-11-30", value: 1 },
  ];
  assert.deepEqual(
    perDay(rows, "2026-12-01", "2026-12-03").map((r) => r.value),
    [5, 0, 7],
  );
  assert.deepEqual(lastMonths("2026-02-10", 3), [
    "2025-12",
    "2026-01",
    "2026-02",
  ]);
  assert.deepEqual(perMonth(rows, ["2026-11", "2026-12"]), [1, 12]);
});

test("change is a percent of a non-zero earlier figure", () => {
  assert.equal(changePct(150, 100), 50);
  assert.equal(changePct(50, 100), -50);
  assert.equal(changePct(5, 0), null);
});

test("read windows cover an old period without clipping it", async () => {
  const { readWindows } = await import("../lib/reports/ads-overview.ts");
  // An old month, viewed on 24 Dec 2026: the month, the month before it and
  // the last six months are three separate reads, none longer than 400 days.
  const w = readWindows([
    { from: "2025-08-01", to: "2025-08-31" },
    { from: "2025-07-01", to: "2025-07-31" },
    { from: "2026-07-01", to: "2026-12-24" },
  ]);
  assert.deepEqual(w, [
    { from: "2025-07-01", to: "2025-08-31" },
    { from: "2026-07-01", to: "2026-12-24" },
  ]);
  // A long run is cut into reads of at most 400 days, with no gap or overlap.
  const long = readWindows([{ from: "2025-01-01", to: "2026-12-24" }]);
  assert.equal(long[0].from, "2025-01-01");
  assert.equal(long.at(-1)?.to, "2026-12-24");
  for (const x of long) assert.ok(daysBetween(x.from, x.to) <= 400);
  assert.equal(
    long.reduce((n, x) => n + daysBetween(x.from, x.to), 0),
    daysBetween("2025-01-01", "2026-12-24"),
  );
});
