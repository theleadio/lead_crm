// SalesProcess Facebook / Widget / LinkedIn entries -> history touchpoints
// (23 Dec). Pure.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cleanPhone,
  entriesFromAllForms,
  entriesFromFacebook,
  facebookAnswers,
  entriesFromWidget,
  namesAgree,
  parseCsv,
  parseSubmissionDate,
  planEntryTouchpoints,
} from "../lib/import/ghl-form-entries.ts";

test("submission dates read as Kuala Lumpur time", () => {
  assert.equal(
    parseSubmissionDate("Dec 23rd 2026, 8:17 am"),
    "2026-12-23T08:17:00+08:00",
  );
  assert.equal(
    parseSubmissionDate("Mar 4th 2026, 6:02 pm"),
    "2026-03-04T18:02:00+08:00",
  );
  assert.equal(
    parseSubmissionDate("Jan 1st 2026, 12:05 am"),
    "2026-01-01T00:05:00+08:00",
  );
  assert.equal(parseSubmissionDate("nonsense"), null);
});

test("the Excel wrapper around a phone is removed", () => {
  assert.equal(cleanPhone('="+60 16 466 6096"'), "+60 16 466 6096");
  assert.equal(cleanPhone("+60123"), "+60123");
});

test("csv: quotes, commas and newlines inside a cell", () => {
  const rows = parseCsv('a,b\r\n"x, y","say ""hi""\nthere"\n');
  assert.deepEqual(rows, [{ a: "x, y", b: 'say "hi"\nthere' }]);
});

test("names agree on a shared word, not on a different name", () => {
  assert.equal(namesAgree("Wan Syahirah Binti Mohd", "Syahirah Wan"), true);
  assert.equal(namesAgree("Tan Khai Teek", "Lim Mei Ling"), false);
  assert.equal(namesAgree("", "Lim Mei Ling"), false);
  assert.equal(namesAgree("BILLY LEE 李东洆", "李东洆"), true);
});

const people = [
  {
    id: "p1",
    email_norm: "a@x.com",
    phone_e164: "+60123456789",
    full_name: "Alice Tan",
  },
  {
    id: "p2",
    email_norm: null,
    phone_e164: "+60111111111",
    full_name: "Bob Lim",
  },
  {
    id: "p3",
    email_norm: null,
    phone_e164: "+60122222222",
    full_name: "Carol Wong",
  },
  {
    id: "p4",
    email_norm: null,
    phone_e164: "+60122222222",
    full_name: "Carol Wong",
  },
];
const fb = (over: Record<string, string>) => ({
  "Submission Date": "Sep 23rd 2026, 7:20 pm",
  facebookLeadId: "L1",
  facebookFormName: "Sep 2026 Webinar",
  Campaign: "LEAD | Sep",
  email: "",
  phone: "",
  name: "",
  ...over,
});

test("matches by email, then by phone when the name agrees", () => {
  const entries = entriesFromFacebook([
    fb({ facebookLeadId: "L1", email: "a@x.com" }),
    fb({ facebookLeadId: "L2", phone: "+60 11-111 1111", name: "Bob" }),
    fb({ facebookLeadId: "L3", phone: "+60111111111", name: "Somebody Else" }),
    fb({ facebookLeadId: "L4", phone: "+60 12 222 2222", name: "Carol Wong" }),
    fb({ facebookLeadId: "L5", email: "nobody@x.com" }),
  ]);
  const { rows, stats } = planEntryTouchpoints(entries, people, new Set());
  assert.deepEqual(
    rows.map((r) => r.person_id),
    ["p1", "p2"],
  );
  assert.equal(stats["facebook: skip, phone match but a different name"], 1);
  assert.equal(stats["facebook: skip, phone shared by several people"], 1);
  assert.equal(stats["facebook: skip, no person in the CRM"], 1);
});

test("rows are old history: import channel, no UTM, no click id, never first touch", () => {
  const [row] = planEntryTouchpoints(
    entriesFromFacebook([fb({ email: "a@x.com" })]),
    people,
    new Set(),
  ).rows;
  assert.deepEqual(Object.keys(row).sort(), [
    "channel",
    "external_ref",
    "form_name",
    "is_first_touch",
    "occurred_at",
    "person_id",
  ]);
  assert.equal(row.channel, "import");
  assert.equal(row.is_first_touch, false);
  assert.equal(row.occurred_at, "2026-09-23T19:20:00+08:00");
  assert.equal(
    row.form_name,
    "Facebook lead form: Sep 2026 Webinar | LEAD | Sep",
  );
  assert.equal(row.external_ref, "ghl-fb:L1");
});

test("a re-run adds nothing twice, and a repeated entry counts once", () => {
  const entries = entriesFromFacebook([
    fb({ email: "a@x.com" }),
    fb({ email: "a@x.com" }),
  ]);
  assert.equal(planEntryTouchpoints(entries, people, new Set()).rows.length, 1);
  assert.equal(
    planEntryTouchpoints(entries, people, new Set(["ghl-fb:L1"])).rows.length,
    0,
  );
});

test("widget entries carry the page, not the page's full address", () => {
  const [e] = entriesFromWidget([
    {
      "Submission Date": "Dec 23rd 2026, 8:17 am",
      email: "a@x.com",
      phone: "",
      name: "",
      documentURL: "https://ai.thelead.io/en/workshop/claude-ai-mastery?utm=1",
      Campaign: "",
    },
  ]);
  assert.equal(e.formName, "Widget form: /en/workshop/claude-ai-mastery");
});

test("Facebook answers keep the answer only, never an invented question", () => {
  assert.deepEqual(
    facebookAnswers(
      'yA8Tg0tVS44iZf7nhu1z Working professional , x3qDQVL597Wvi90BwYcV No , RpNnwMxFyu6NlzDgPq97 Just exploring "',
    ),
    ["Working professional", "No", "Just exploring"],
  );
  assert.deepEqual(facebookAnswers(""), []);
  const [e] = entriesFromFacebook([
    fb({ email: "a@x.com", customFields: "x3qDQVL597Wvi90BwYcV Yes" }),
  ]);
  assert.equal(
    e.formName,
    "Facebook lead form: Sep 2026 Webinar | LEAD | Sep | Answers: Yes",
  );
});

test("an all-forms entry is labelled only 'SalesProcess form' plus its answers", () => {
  const [e] = entriesFromAllForms([
    {
      "Submission Date": "Jun 3rd 2026, 2:05 pm",
      Email: "a@x.com",
      "Phone Number": "",
      "Full Name": "Alice",
      "Last Name 姓氏": "Tan",
      URL: "https://ai.thelead.io/en/workshop/claude-ai-mastery?x=1",
      "Are you applying for HRDC grant?": "Yes, HRDC",
      "Your company name (Full name based on SSM for HRDC purpose)":
        "Example Sdn Bhd",
      "Company Address": '="-"',
      "How many pax would you like to sign up?": "2",
    },
  ]);
  assert.equal(e.name, "Alice Tan");
  assert.equal(
    e.formName,
    "SalesProcess form | HRDC: Yes, HRDC | Company: Example Sdn Bhd | Seats: 2 | Page: /en/workshop/claude-ai-mastery",
  );
});

test("an all-forms entry the dated-form import already copied is skipped", () => {
  const entries = entriesFromAllForms([
    {
      "Submission Date": "Nov 18th 2026, 1:26 pm",
      Email: "a@x.com",
      URL: "",
    },
  ]);
  const minute = Math.floor(Date.parse("2026-11-18T13:26:00+08:00") / 60000);
  const { rows, stats } = planEntryTouchpoints(
    entries,
    people,
    new Set(),
    new Set([`p1|${minute}`]),
  );
  assert.equal(rows.length, 0);
  assert.equal(
    stats["allforms: skip, already in the CRM from a dated form"],
    1,
  );
});
