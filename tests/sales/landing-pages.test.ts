import { test } from "node:test";
import assert from "node:assert/strict";
import { SPECS } from "../../scripts/sales/landing-pages/pages/index.ts";

test("every enquiry form asks what the contact form asks", () => {
  const forms = JSON.stringify(SPECS).match(/"type":"form"/g) ?? [];
  const asked = JSON.stringify(SPECS).match(/"key":"topic"/g) ?? [];
  assert.ok(forms.length > 0);
  assert.equal(asked.length, forms.length);
});

test("old Vibe Coding (CN) pays on our checkout and drops the dead demo", () => {
  const f = SPECS.find((s) => s.slug === "ai-vibe-coding-cn-old")!;
  const page = JSON.stringify(f.steps[0].page);
  assert.match(page, /ai-vibe-coding-certification-payment-form/);
  assert.doesNotMatch(page, /salesprocess\.com\/payment-link|abangdurian/);
  assert.ok(f.steps.some((s) => s.kind === "checkout"));
});

test("HRDC buttons go to the page's own enquiry form until there is an HRDC form", () => {
  for (const slug of ["ai-vibe-coding-cn-old", "claude-ai-mastery-cn"]) {
    const page = JSON.stringify(
      SPECS.find((s) => s.slug === slug)!.steps[0].page,
    );
    assert.match(page, /"type":"form"/);
    assert.match(page, /"action":"form"/);
    assert.doesNotMatch(page, /salesprocess\.com\/widget|待补/);
  }
});
