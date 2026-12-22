import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// A signed-in person whose role may not use a screen reads "You don't have
// access", not a 404. A missing record is still a 404.
const guarded = [
  "enrolments/page.tsx",
  "classes/new/page.tsx",
  "website/page.tsx",
  "enquiries/page.tsx",
  "enquiries/new/page.tsx",
  "enquiries/[id]/page.tsx",
  "inbox/page.tsx",
  "reports/ads/page.tsx",
  "settings/page.tsx",
  "classes/[id]/page.tsx",
  "courses/[id]/page.tsx",
  "payments/[id]/match/page.tsx",
];
for (const f of guarded) {
  test(`${f} shows the no-access notice`, () => {
    const src = readFileSync(`app/(app)/(crm)/${f}`, "utf8");
    assert.match(src, /return <NoAccess \/>/);
    assert.doesNotMatch(src, /if \(!user \|\| !/);
  });
}
test("NoAccess says what happened", () => {
  const src = readFileSync("app/(app)/(crm)/ui.tsx", "utf8");
  assert.match(src, /You don&apos;t have access to this page/);
});
