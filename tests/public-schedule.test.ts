// The class labels the /register page shows (once the 10.1 schedule page's
// rules), with no database and no server, and which paths skip the session
// proxy. The schedule page itself moved to the website on 8 Dec 2026.
import { isGatedPath } from "../lib/auth/gated-routes.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { ScheduleClass } from "../lib/public/schedule.ts";
import {
  courseName,
  languageLabel,
  placeLabel,
  seatsLabel,
  splitTemplate,
  timeLabel,
} from "../app/(public)/schedule/schedule-view.ts";
import { dictionary } from "../app/(public)/dictionaries.ts";

// The words each locale's page renders. The view helpers take a dictionary
// rather than holding one, so these are the two arguments every label test
// needs (website-localisation).
const EN = dictionary("en");
const ZH = dictionary("zh");

// Same shape as the matcher test in tests/public-api-db.test.ts: the matcher
// is a static string, so the file is the only place to read it from.
function proxyMatcher(): RegExp {
  const src = readFileSync(new URL("../proxy.ts", import.meta.url), "utf8");
  const matcher = /matcher:\s*\[\s*"([^"]+)"/.exec(src)?.[1];
  assert.ok(matcher, "matcher not found in proxy.ts");
  return new RegExp(`^${matcher}$`);
}

test("proxy matcher: only static assets skip the proxy; public pages pass it ungated", async () => {
  // The matcher is wide on purpose: the public host (ai.thelead.io) serves
  // its own pages at /help, /register and so on, so the proxy must see them.
  // On the app host the public pages are not gated (lib/auth/gated-routes.ts),
  // so they still need no session.
  const re = proxyMatcher();
  for (const p of ["/_next/static/a.js", "/_next/image", "/favicon.ico"])
    assert.equal(re.test(p), false, `${p} should bypass the proxy`);
  for (const p of ["/schedule", "/register/AIA-2611-KL", "/zh", "/people", "/"])
    assert.equal(re.test(p), true, `${p} should reach the proxy`);
  for (const p of [
    "/schedule",
    "/enquiry",
    "/register",
    "/register/AIA-2611-KL",
    "/register/thank-you",
    "/zh/schedule",
    "/zh/enquiry",
    "/zh/register/AIA-2611-KL",
    "/zh",
    "/api/public/schedule",
    "/api/public/leads",
    "/api/public/register",
  ])
    assert.equal(isGatedPath(p), false, `${p} should not need a session`);
  for (const p of [
    "/people",
    "/companies",
    "/deals",
    "/classes",
    "/settings",
    "/dashboard",
  ])
    assert.equal(isGatedPath(p), true, `${p} should need a session`);
});

// The card and filter decisions §8.1's nullable fields drive. Pure functions,
// so no React and no server: the page wires them, these prove them.
const base = {
  id: "1",
  code: "AIA-2610-EN",
  courseName: "AI Agentic Automation",
  courseNameEn: "AI Agentic Automation",
  courseNameZh: "AI 智能体自动化",
  track: "certification",
  language: "en",
  startDate: "2026-11-02",
  endDate: "2026-11-03",
  startTime: "09:00",
  endTime: "17:00",
  mode: "in_person",
  venueName: "AI365 Hub",
  city: "Kuala Lumpur",
  priceMyr: "3200.00",
  hrdcClaimable: true,
  seatsLabel: "available",
  registerUrl: "https://thelead.io/register/AIA-2610-EN",
} satisfies ScheduleClass;

const cls = (over: Partial<ScheduleClass> = {}): ScheduleClass => ({
  ...base,
  ...over,
});

test("a class with no time shows the date alone", () => {
  assert.equal(timeLabel(cls({ startTime: null, endTime: null })), null);
  assert.equal(timeLabel(cls()), "09:00 – 17:00");
  assert.equal(timeLabel(cls({ endTime: null })), "09:00");
});

test("an online class shows Online, not an empty venue", () => {
  assert.equal(
    placeLabel(cls({ mode: "online", venueName: null, city: null }), EN),
    "Online",
  );
  assert.equal(placeLabel(cls(), EN), "AI365 Hub, Kuala Lumpur");
});

// The feed options are invisible to the pure-function tests above and quietly
// load-bearing: drop the tag and O38's purge stops reaching this page, drop the
// revalidate and every visitor hits the database.
test("the page's feed is cached five minutes under the tag O38 purges, and asks for §14's full 100", () => {
  const src = readFileSync(
    new URL("../app/(public)/schedule/feed.ts", import.meta.url),
    "utf8",
  );
  assert.match(src, /revalidate:\s*300/);
  assert.match(src, /tags:\s*\[\s*"public-schedule"\s*\]/);
  assert.match(src, /limit:\s*100/);
  // No HTTP hop and no key on this side: that is what lets the page prerender
  // at build time, with no server listening.
  assert.doesNotMatch(src, /fetch\(|APP_BASE_URL|PUBLIC_API_KEY/);
});

// Both locales render the same classes with their own words (§10.5,
// website-localisation). What must not move: the course name, the venue, the
// city, the dates and the class's own teaching language.
test("the card's own words are localised and the class's data is not", () => {
  const c = cls({ seatsLabel: "few_seats" });

  assert.equal(seatsLabel(c, EN), "Few seats left");
  assert.notEqual(seatsLabel(c, ZH), seatsLabel(c, EN));
  assert.equal(seatsLabel(c, ZH), ZH["card.seats.few_seats"]);

  assert.equal(EN["card.hrdc"], "HRDC claimable");
  assert.notEqual(ZH["card.hrdc"], EN["card.hrdc"]);

  // An online class's word is copy; a venue and a city are data.
  const online = cls({ mode: "online", venueName: null, city: null });
  assert.notEqual(placeLabel(online, ZH), placeLabel(online, EN));
  assert.equal(placeLabel(c, ZH), placeLabel(c, EN));
});

test("the language badge names the class's language in the page's words", () => {
  // Which class it is does not change; the word for it follows the reader.
  assert.equal(languageLabel("en", EN), "English");
  assert.equal(languageLabel("zh", EN), "中文");
  assert.equal(languageLabel("en", ZH), "英文");
  assert.equal(languageLabel("zh", ZH), "中文");
  // A value the feed could only give us after a schema change is shown as it
  // came rather than guessed at, in either locale.
  assert.equal(languageLabel("ms", EN), "ms");
  assert.equal(languageLabel("ms", ZH), "ms");
});

// ---- The class's name, and the language it is read in (§10.5) -------------

test("course name: each page shows the name in its own language", () => {
  assert.deepEqual(courseName(cls(), "en"), {
    text: "AI Agentic Automation",
    lang: null,
  });
  assert.deepEqual(courseName(cls(), "zh"), {
    text: "AI 智能体自动化",
    lang: null,
  });
});

test("course name: the page's language is not asserted twice", () => {
  // The name is already in the page's language, so `<html lang>` says it and
  // the element says nothing (WCAG 3.1.2 is about the parts that differ).
  assert.equal(courseName(cls(), "en").lang, null);
  assert.equal(courseName(cls(), "zh").lang, null);
});

test("course name: a course with no Chinese name falls back and says so", () => {
  const n = courseName(cls({ courseNameZh: null }), "zh");
  assert.deepEqual(n, { text: "AI Agentic Automation", lang: "en" });
});

test("course name: the class's teaching language does not pick the name", () => {
  // A Chinese-taught class on the English page reads its English name, and
  // an English-taught class on the Chinese page reads its Chinese one. What
  // the class is taught in is the badge's business, not the heading's.
  assert.equal(
    courseName(cls({ language: "zh" }), "en").text,
    "AI Agentic Automation",
  );
  assert.equal(
    courseName(cls({ language: "en" }), "zh").text,
    "AI 智能体自动化",
  );
});

test("heading template: both dictionaries split around the course name", () => {
  for (const t of [EN, ZH]) {
    for (const key of ["register.heading", "enquiry.heading.class"] as const) {
      const [before, after] = splitTemplate(t[key]);
      assert.equal(before + "{course}" + after, t[key]);
      assert.ok(before.length > 0, `${key} has words before the name`);
    }
  }
});

test("heading template: a template with no placeholder keeps its words", () => {
  assert.deepEqual(splitTemplate("Register"), ["Register", ""]);
});
