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
