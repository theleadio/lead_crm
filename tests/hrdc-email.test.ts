// The HRDC grant email: its submit-by date and its wording (22 Dec 2026).
import { test } from "node:test";
import assert from "node:assert/strict";
import { hrdcEmail, type HrdcEmailFields } from "../lib/deals/hrdc-email.ts";
import { submitBy, tooCloseToClass } from "../lib/deals/hrdc-submit-by.ts";

const holidays = new Set(["2026-12-25", "2027-01-01"]);

test("submit-by: 2 days on, 2 more until it is a working day", () => {
  assert.equal(submitBy("2026-12-22", holidays), "2026-12-24");
  assert.equal(submitBy("2026-12-23", holidays), "2026-12-29"); // 25 holiday, 27 Sunday
  assert.equal(submitBy("2026-12-24", holidays), "2026-12-28"); // 26 Saturday
  assert.equal(submitBy("2026-12-30", holidays), "2027-01-05"); // 1 Jan holiday, 3 Jan Sunday
});

test("too close: under 3 days before the class", () => {
  assert.equal(tooCloseToClass("2026-12-24", "2026-12-27"), false);
  assert.equal(tooCloseToClass("2026-12-24", "2026-12-26"), true);
  assert.equal(tooCloseToClass("2026-12-24", null), false);
});

const fields: HrdcEmailFields = {
  name: "Kim Yeng",
  programme: "AI Business Professional",
  programmeCode: "10001793595",
  submitBy: "2026-12-22",
  participants: "Kim Yeng, Tan Mei Ling",
  claudeNote: true,
};

test("wording: the whole email, as agreed", () => {
  const m = hrdcEmail(fields);
  assert.equal(
    m.subject,
    "HRD Corp grant application: AI Business Professional",
  );
  assert.equal(
    m.text,
    `Hi Kim Yeng,

Please find attached the programme brochure and quotation for your HRD Corp grant application.
Kindly ensure that you select the correct course code - 10001793595 AI Business Professional.

Please submit your applications by 22 Dec 2026 to allow sufficient time for HRDC approval at least three (3) days before the training date. The approval timeline is subject to HRDC's review process.

Participants: Kim Yeng, Tan Mei Ling

Once submitted, kindly provide the following details of attendees for our records and coordination:
- Grant ID
- Full Name
- IC Number
- Contact Number
- Email Address

To get the most out of the hands-on sessions, you'll need Claude Desktop installed and an active Claude Pro subscription.
Please note the free plan won't be sufficient for the exercises, so do get this sorted before the workshop.

Should you require any assistance, feel free to contact us.

Thank you.

Best regards,
LEAD`,
  );
});

test("wording: the optional blocks leave no gap; names are escaped in HTML", () => {
  const m = hrdcEmail({
    ...fields,
    name: "<b>x</b>",
    participants: "  ",
    claudeNote: false,
  });
  assert.doesNotMatch(m.text, /Claude|Participants|\n\n\n/);
  assert.doesNotMatch(m.html, /<b>/);
  assert.match(m.html, /&#60;b&#62;x/);
  assert.match(m.html, /- Grant ID<br>/);
});
