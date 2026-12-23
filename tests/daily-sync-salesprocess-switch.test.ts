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
  for (const job of ["ads:", "wati-ctwa:", "lms:"]) {
    const i = yml.indexOf("\n  " + job);
    assert.ok(i > 0, job);
    assert.doesNotMatch(yml.slice(i, i + 120), /SALESPROCESS_ENDED/);
  }
});
