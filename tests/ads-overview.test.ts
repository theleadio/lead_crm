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
