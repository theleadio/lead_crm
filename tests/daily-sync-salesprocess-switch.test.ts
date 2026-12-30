import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// SalesProcess closes on 31 Dec 2026: the nightly import job must be
// switchable off with one Actions variable, so it does not fail every night.
test("daily-sync ghl job is skipped when SALESPROCESS_ENDED is true", () => {
  const yml = readFileSync(".github/workflows/daily-sync.yml", "utf8");
  const block = yml.slice(yml.indexOf("\n  ghl:"));
  assert.match(
    block.split("\n").slice(0, 3).join("\n"),
    /if: \$\{\{ vars\.SALESPROCESS_ENDED != 'true' \}\}/,
  );
  // the other nightly jobs must keep running
  for (const job of ["ads:", "lms:"]) {
    const i = yml.indexOf("\n  " + job);
    assert.ok(i > 0, job);
    assert.doesNotMatch(yml.slice(i, i + 120), /SALESPROCESS_ENDED/);
  }
});

// WATI's monthly API limit was used up on 27 Dec 2026: no scheduled job may
// call WATI. (Hand-run scripts are separate.)
test("daily-sync has no WATI job and no WATI secret", () => {
  const yml = readFileSync(".github/workflows/daily-sync.yml", "utf8");
  assert.doesNotMatch(yml, /\n  wati-ctwa:/);
  assert.doesNotMatch(yml, /WATI_API_(HOST|TOKEN): \$\{\{/);
});

// The hourly buyer import stops by itself after SalesProcess ends, so it does
// not fail every night; the last run still catches orders of late 31 Dec.
test("salesprocess-orders skips itself from 1 Jan 2027 03:00 MYT or when SALESPROCESS_ENDED is true", () => {
  const yml = readFileSync(".github/workflows/salesprocess-orders.yml", "utf8");
  assert.match(yml, /\$ENDED" = "true" \]/);
  const m = yml.match(/date -u -d '([^']+)'/);
  assert.ok(m, "cut-off date present");
  assert.equal(m![1], "2026-12-31T19:00:00Z");
  // 19:00 UTC on 31 Dec = 03:00 MYT on 1 Jan; the 02:50 MYT run is before it
  assert.ok(Date.parse("2026-12-31T18:50:00Z") < Date.parse(m![1]));
  assert.ok(Date.parse("2026-12-31T19:50:00Z") >= Date.parse(m![1]));
  assert.match(yml, /skip=ended/);
});
