import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadPayments } from "../../scripts/sales/landing-pages/generic.ts";
import { checkAnswers } from "../../lib/sales/sites/answers.ts";
import { customFieldSchema } from "../../lib/sales/sites/model.ts";
import { chosenLanguage } from "../../lib/sales/sites/forms.ts";
import { SPECS } from "../../scripts/sales/landing-pages/pages/index.ts";
import { EVENT_SPECS } from "../../scripts/sales/landing-pages/pages/free-events.ts";

test("every enquiry form asks what the public /enquiry form asks", () => {
  // Free event RSVP pages are leads only and drop the HRDC question on
  // purpose (free-events.ts); they are checked on their own below.
  const all = JSON.stringify(SPECS.filter((s) => !EVENT_SPECS.includes(s)));
  // The 2-pax companion form only collects the second attendee's details.
  const companions = (all.match(/"formName":"companion:/g) ?? []).length;
  const forms = Array.from({
    length: (all.match(/"type":"form"/g) ?? []).length - companions,
  });
  assert.ok(forms.length > 0);
  for (const key of ["preferredLanguage", "hrdc"])
    assert.equal(
      (all.match(new RegExp(`"key":"${key}"`, "g")) ?? []).length,
      forms.length,
    );
  assert.equal(
    (all.match(/"fields":\["company","jobTitle","message"\]/g) ?? []).length,
    forms.length,
  );
});

test("free event RSVP forms ask no HRDC question (leads only)", () => {
  assert.ok(EVENT_SPECS.length > 0);
  assert.doesNotMatch(JSON.stringify(EVENT_SPECS), /"key":"hrdc"/);
});

test("no page still opens a SalesProcess HRDC form", () => {
  assert.doesNotMatch(JSON.stringify(SPECS), /salesprocess\.com\/widget/);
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
    assert.match(
      page,
      /"action":"form"|"url":"#s-enquiry|"url":"#[\w-]*enquiry/,
    );
    assert.doesNotMatch(page, /待补/);
  }
});

test("every priced ticket line in payments.txt is on its checkout", () => {
  const lines = readFileSync(
    new URL(
      "../../scripts/sales/landing-pages/src/payments.txt",
      import.meta.url,
    ),
    "utf8",
  ).split(/\r?\n/);
  const payments = loadPayments();
  let pay = "";
  const expected = new Map<string, number>();
  for (const l of lines) {
    if (l.startsWith("@pay ")) pay = l.slice(5).trim();
    else if (l.startsWith("intake ") && Number(l.split("⟂")[1]) !== 0)
      expected.set(pay, (expected.get(pay) ?? 0) + 1);
  }
  for (const [path, n] of expected)
    assert.equal(
      payments.get(path)!.intakes.filter(([, price]) => price > 0).length,
      n,
      path,
    );
  const video = JSON.stringify(
    SPECS.find((s) => s.slug === "claude-video-editing-cn")!.steps,
  );
  assert.match(video, /2人同行 VIP/);
  // The ticket table fetches prices at run time, so the 2-pax ticket is checked in its data.
  assert.ok(
    payments
      .get("/claude-ai-video-editing-payment-form")!
      .intakes.some(([, price]) => price === 368),
  );
});

test("the HRDC tick box marks the lead", () => {
  const claim = "I'd like to claim this under HRDC.";
  const field = {
    key: "hrdc",
    label: "HRDC",
    kind: "multi" as const,
    options: [claim],
    hrdcOption: claim,
  };
  assert.equal(customFieldSchema.safeParse(field).success, true);
  const ticked = checkAnswers([field], { hrdc: [claim] });
  const blank = checkAnswers([field], { hrdc: [] });
  assert.ok(ticked.ok && ticked.hrdc);
  assert.ok(blank.ok && !blank.hrdc);
});

test("the preferred language question sets the lead's language", () => {
  const asked = [{ key: "preferredLanguage" }];
  assert.equal(chosenLanguage(asked, { preferredLanguage: "中文" }), "zh");
  assert.equal(chosenLanguage(asked, {}), undefined);
  assert.equal(chosenLanguage([], { preferredLanguage: "中文" }), undefined);
});
