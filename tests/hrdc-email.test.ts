// The HRDC grant email: its submit-by date and its wording (22 Dec 2026).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  hrdcEmail,
  movedEnd,
  standardMessage,
  type HrdcEmailFields,
} from "../lib/deals/hrdc-email.ts";
import { fromRuns, plainText } from "../lib/deals/message-marks.ts";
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
  trainingDate: "2027-01-13",
  trainingEnd: "",
  subject: null,
  participants: "Kim Yeng, Tan Mei Ling",
  claudeNote: true,
  ask: "details",
  message: null,
};

test("wording: the whole email, as agreed", () => {
  const m = hrdcEmail(fields);
  assert.equal(m.subject, "HRDC | AI Business Professional (13 January 2027)");
  assert.equal(
    m.text,
    `Hi Kim Yeng,

Please find attached the programme brochure and quotation for your HRD Corp grant application.
Kindly ensure that you select the correct course code - 10001793595 AI Business Professional.

Please submit your applications by 22 Dec 2026 to allow sufficient time for HRDC approval at least three (3) days before the training date.
The approval timeline is subject to HRDC's review process.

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

test("subject: every day of the class; staff's own subject wins", () => {
  const dates = (trainingDate: string, trainingEnd: string) =>
    hrdcEmail({ ...fields, trainingDate, trainingEnd }).subject.slice(
      "HRDC | AI Business Professional (".length,
      -1,
    );
  assert.equal(dates("2027-01-25", "2027-01-26"), "25 & 26 January 2027");
  assert.equal(dates("2027-01-25", "2027-01-27"), "25 – 27 January 2027");
  assert.equal(
    dates("2027-01-31", "2027-02-01"),
    "31 January & 1 February 2027",
  );
  assert.equal(
    dates("2026-12-31", "2027-01-01"),
    "31 December 2026 & 1 January 2027",
  );
  assert.equal(dates("2027-01-25", "2027-01-25"), "25 January 2027");
  assert.equal(dates("2027-01-25", ""), "25 January 2027");
  assert.equal(
    hrdcEmail({ ...fields, subject: "HRDC | AI Agents Foundation" }).subject,
    "HRDC | AI Agents Foundation",
  );
});

test("wording: the user guide is named with the quotation attached or linked", () => {
  assert.match(
    hrdcEmail(fields, null, true).text,
    /attached the programme brochure, quotation and HRDC user guide for your/,
  );
  const linked = hrdcEmail(fields, "https://bukku.test/q/1", true).text;
  assert.match(
    linked,
    /attached the programme brochure and HRDC user guide for your/,
  );
  assert.match(linked, /The quotation is here: https:\/\/bukku\.test\/q\/1/);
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

test("wording: Grant ID only asks for nothing else", () => {
  const { text } = hrdcEmail({ ...fields, ask: "grant_id" });
  assert.match(
    text,
    /\n\nOnce submitted, kindly provide the Grant ID for our records\.\n\n/,
  );
  assert.doesNotMatch(text, /IC Number|Contact Number|attendees/);
});

test("an edited message goes as typed: escaped, with the yellow and the bold staff left in it", () => {
  const typed = `${standardMessage(fields)}\r\n\r\nP.S. <b>Free</b> parking`;
  const m = hrdcEmail({ ...fields, message: typed });
  assert.equal(m.text, plainText(typed).replace(/\r\n/g, "\n"));
  assert.match(
    m.html,
    /<br><br>P\.S\. &#60;b&#62;Free&#60;\/b&#62; parking<\/div>$/,
  );
  assert.match(m.html, /background:#ff0/);
  assert.match(m.html, /by <strong>22 Dec 2026<\/strong> to/);
});

// The message inside the one <div> that sets the font.
const inner = (html: string) =>
  html.match(/^<div style="[^"]*Arial[^"]*">(.*)<\/div>$/)?.[1];

test("the email keeps the box's spaces and blank lines", () => {
  const m = hrdcEmail({ ...fields, message: "a   b\n\n\n  c" });
  assert.equal(inner(m.html), "a&#160;&#160; b<br><br><br>&#160; c");
  assert.equal(m.text, "a   b\n\n\n  c");
});

test("moving the first day moves the last one with it", () => {
  assert.equal(
    movedEnd("2027-01-25", "2027-01-26", "2027-01-20"),
    "2027-01-21",
  );
  assert.equal(
    movedEnd("2027-01-30", "2027-01-31", "2027-01-31"),
    "2027-02-01",
  );
  assert.equal(movedEnd("2027-01-13", "", "2027-01-12"), "");
  assert.equal(movedEnd("2027-01-13", "2027-01-13", "2027-01-12"), "");
  assert.equal(movedEnd("2027-01-25", "2027-01-26", ""), "");
  assert.equal(movedEnd("", "2027-01-26", "2027-01-25"), "2027-01-26");
  assert.equal(movedEnd("", "2027-01-26", "2027-01-27"), "");
});

test("marks: a changed course code stays yellow; staff can mark any words", () => {
  const changed = hrdcEmail({
    ...fields,
    message: standardMessage(fields).replace(
      "10001793595 AI Business",
      "123 My",
    ),
  });
  assert.match(
    changed.html,
    /<strong style="background:#ff0;color:#000">course code - 123 My Professional\.<\/strong>/,
  );
  const message = fromRuns([
    { text: "Bring ", yellow: false, bold: false },
    { text: "a lap", yellow: true, bold: false },
    { text: "top\n\nand", yellow: true, bold: false },
    { text: " ID", yellow: false, bold: true },
  ]);
  const m = hrdcEmail({ ...fields, message });
  assert.equal(m.text, "Bring a laptop\n\nand ID");
  assert.equal(
    inner(m.html),
    'Bring <span style="background:#ff0;color:#000">a laptop</span><br><br>' +
      '<span style="background:#ff0;color:#000">and</span><strong> ID</strong>',
  );
});

test("marks: a broken one still gives whole tags and no marks in the text", () => {
  const [open] = fromRuns([{ text: "x", yellow: true, bold: false }]);
  const m = hrdcEmail({ ...fields, message: `a ${open}b\nc` });
  assert.equal(m.text, "a b\nc");
  assert.equal(
    inner(m.html),
    'a <span style="background:#ff0;color:#000">b</span><br>c',
  );
});

test("the course code is highlighted and the date is bold; no training date, no brackets", () => {
  const m = hrdcEmail({ ...fields, programme: "A & B $&", trainingDate: "" });
  assert.equal(m.subject, "HRDC | A & B $&");
  assert.match(
    m.html,
    /<strong style="background:#ff0;color:#000">course code - 10001793595 A &#38; B \$&#38;\.<\/strong>/,
  );
  assert.match(m.html, /by <strong>22 Dec 2026<\/strong> to/);
});
