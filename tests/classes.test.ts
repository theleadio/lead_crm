// Spec §9.8 Classes list: the query the screen may ask for, and the status
// colours it renders. No database — the list query and the display map are
// both pure.
import test from "node:test";
import assert from "node:assert/strict";
import {
  CLASS_STATUSES,
  classStatusBadge,
  classFullName,
  classLabel,
  classTitle,
  enrolmentLine,
  seatBarColor,
} from "../lib/classes/types.ts";
import {
  classListQuerySchema,
  readClassParams,
} from "../lib/validation/class-query.ts";

const parse = (input: Record<string, string>) =>
  classListQuerySchema.safeParse(readClassParams(new URLSearchParams(input)));

test("no query means upcoming classes, page 1 of 25", () => {
  const r = parse({});
  assert.ok(r.success);
  assert.deepEqual(r.data, {
    when: "upcoming",
    page: 1,
    limit: 25,
    courseId: undefined,
    status: undefined,
    language: undefined,
    // §9.0 links here with filter[pendingNotice]=true; absent means the whole
    // list, not "no pending notice".
    pendingNotice: undefined,
    sort: undefined,
  });
});

test("the past view is asked for by name", () => {
  const r = parse({ when: "past" });
  assert.ok(r.success);
  assert.equal(r.data.when, "past");
});

test("the three filters parse from filter[...]", () => {
  const courseId = "3f2504e0-4f89-11d3-9a0c-0305e82c3301";
  const r = parse({
    "filter[courseId]": courseId,
    "filter[status]": "cancelled",
    "filter[language]": "zh",
    sort: "-course",
  });
  assert.ok(r.success);
  assert.equal(r.data.courseId, courseId);
  assert.equal(r.data.status, "cancelled");
  assert.equal(r.data.language, "zh");
  assert.equal(r.data.sort, "-course");
});

test("anything outside the allow-lists is rejected", () => {
  const bad: Record<string, string>[] = [
    { when: "soon" },
    { "filter[status]": "finished" },
    { "filter[language]": "ms" },
    { "filter[courseId]": "AIA-2610-EN" },
    { sort: "online_url" },
    { sort: "price" },
    { limit: "500" },
    { limit: "0" },
    { page: "0" },
  ];
  for (const input of bad)
    assert.equal(parse(input).success, false, JSON.stringify(input));
});

test("every §5 class_status has a §9.8 label and colour", () => {
  for (const status of CLASS_STATUSES) {
    const badge = classStatusBadge(status);
    assert.ok(badge.label.length > 0, status);
    assert.ok(badge.variant.length > 0, status);
    assert.ok(seatBarColor(status).startsWith("bg-"), status);
  }
  assert.deepEqual(classStatusBadge("open"), {
    label: "Open",
    variant: "success",
  });
  assert.deepEqual(classStatusBadge("few_seats"), {
    label: "Few seats",
    variant: "warning",
  });
  assert.deepEqual(classStatusBadge("full"), {
    label: "Full",
    variant: "default",
  });
  assert.deepEqual(classStatusBadge("cancelled"), {
    label: "Cancelled",
    variant: "destructive",
  });
});

test("a status the screen doesn't know shows as plain text", () => {
  assert.deepEqual(classStatusBadge("postponed"), {
    label: "postponed",
    variant: "secondary",
  });
});

test("level mix counts seat-holders only, a person in every group they fit", async () => {
  const { levelMix } = await import("../lib/classes/types.ts");
  const row = (over: Partial<import("../lib/classes/types.ts").RosterRow>) => ({
    id: "e",
    personId: "p",
    personName: "n",
    status: "confirmed",
    payerType: "self",
    bookerName: null,
    pricePaidMyr: null,
    seatReservedUntil: null,
    createdAt: "",
    holdsSeat: true,
    paymentStatus: null,
    firstTimer: false,
    priorMastery: false,
    priorCertification: false,
    leadersClub: false,
    companyName: null,
    icNumber: null,
    remark: null,
    version: 1,
    fundingType: null,
    email: null,
    phone: null,
    ...over,
  });
  const rows = [
    row({ firstTimer: true }),
    row({ priorMastery: true, priorCertification: true, leadersClub: true }),
    row({}), // workshop alum: no group, still a seat
    row({ holdsSeat: false, firstTimer: true }), // cancelled: not in the room
  ];
  assert.deepEqual(levelMix(rows), {
    seats: 3,
    firstTimers: 1,
    mastery: 1,
    certification: 1,
    leadersClub: 1,
  });
  // LMS unreachable: LC is unknown, not 0.
  assert.equal(levelMix([row({ leadersClub: null })]).leadersClub, null);
});

test("classTitle: an LMS slug reads as the course plus its variant", () => {
  const youth = "Youth Vibe Coding Bootcamp";
  assert.equal(
    classTitle(
      "professional-ai-engineering-certification-2026-12-09-en",
      "Professional AI Engineering Certification",
    ),
    "Professional AI Engineering Certification",
  );
  assert.equal(
    classTitle(
      "ai-agents-online-workshop-2026-12-14-zh",
      "AI Agents Online Workshop",
    ),
    "AI Agents Online Workshop",
  );
  assert.equal(
    classTitle("youth-vibe-coding-bootcamp-2026-12-18-builder", youth),
    `${youth} · Builder`,
  );
  assert.equal(
    classTitle(
      "youth-vibe-coding-bootcamp-2026-12-18-young-founder-vip",
      youth,
    ),
    `${youth} · Young Founder VIP`,
  );
  assert.equal(
    classTitle("claude-ai-mastery-2026-12-29", "Claude AI Mastery"),
    "Claude AI Mastery",
  );
  // Any other code is never shown: the course name stands alone.
  assert.equal(
    classTitle("full-stack-building-2-3-Dec", "AI Full-Stack Building"),
    "AI Full-Stack Building",
  );
  assert.equal(
    classTitle("vibe-coding-kl-2026-10-25-zh-sites", "AI Vibe Coding"),
    "AI Vibe Coding · Sites",
  );
  // A date range's last day is not a variant; a city reads in capitals.
  assert.equal(
    classTitle("full-stack-2026-12-02-03", "AI Full-Stack"),
    "AI Full-Stack",
  );
  assert.equal(
    classTitle("full-stack-2026-12-02-03-kl", "AI Full-Stack"),
    "AI Full-Stack · KL",
  );
  // A number inside the variant stays, so two batches don't read the same.
  assert.equal(
    classTitle("full-stack-2026-12-02-batch-2", "AI Full-Stack"),
    "AI Full-Stack · Batch 2",
  );
});

test("classLabel marks a Chinese run; enrolmentLine reads as words", () => {
  const course = "AI Agents Online Workshop";
  const code = "ai-agents-online-workshop-2026-12-14-zh";
  assert.equal(classLabel(code, course, "zh"), `${course} · Chinese`);
  assert.equal(classLabel(code, course, "en"), course);
  assert.equal(
    enrolmentLine(
      "ai-agentic-automation-certification-2026-11-11-en",
      {
        course: "AI Agentic Automation Certification",
        language: "en",
        start: "2026-11-11",
        end: "2026-11-12",
      },
      "payment_pending",
    ),
    "Enrolment in AI Agentic Automation Certification, 11 – 12 Nov 2026: payment pending",
  );
});

test("classFullName: the class, its dates and its language, never the code", () => {
  const cls = {
    code: "claude-ai-mastery-2027-01-09-zh",
    courseName: "Claude AI Mastery",
    language: "zh",
    startDate: "2027-01-09",
    endDate: "2027-01-09",
  };
  assert.equal(classFullName(cls), "Claude AI Mastery, 09 Jan 2027, Chinese");
  // The Johor Bahru run of the same day is told apart.
  assert.match(
    classFullName({ ...cls, code: cls.code + "-jb", language: "en" }),
    /^Claude AI Mastery · JB, .*, English$/,
  );
});
