import type { ScheduleClass } from "@/lib/public/schedule";
import type { Dict } from "../dictionaries.ts";
import { LOCALE_LANG, type Locale } from "../locale.ts";

// The class labels the /register page shows (once the 10.1 schedule page's
// view rules), in a plain module so they can be tested without React. Values
// must not live in the `"use client"` module: a server component importing one
// gets a client reference, not the value (see tests/client-boundary.test.ts).
//
// Everything that produces a word takes the active locale's dictionary, which
// the server page reads and passes down (§10.5). Nothing here translates what
// the §8.1 feed returned: a course name, a venue, a city and a code are data.

// The language a class is taught in, named in the page's own language: an
// English class reads "English" on the English page and 英文 on the Chinese
// one (§10.5, website-localisation). Which class it is never changes — only
// the word a reader is given for it, the same way the seats label and the
// track are the page's words about the feed's data.
export function languageLabel(language: string, t: Dict): string {
  switch (language) {
    case "en":
      return t["language.en"];
    case "zh":
      return t["language.zh"];
    default:
      return language;
  }
}

// The class's name in the page's own language, with the `lang` it needs
// (§10.5 as read in spec v1.24; the review of #12, item 2). The §8.1 feed
// returns both names, so a Chinese page shows the Chinese one and an English
// page the English one, whatever language the class is taught in. A course
// with no Chinese name falls back to its English name and says so on the
// element, because a screen reader would otherwise read Latin text in the
// Chinese voice (WCAG 3.1.2, Language of Parts). `lang` is null when the name
// is already in the page's language: the subtree says it once, on `<html>`.
// Nothing asserts a language over `courseNameEn` on the English page — it is
// the only name we have there, and claiming a language for a name we cannot
// identify is worse than claiming none.
export function courseName(
  c: Pick<ScheduleClass, "courseNameEn" | "courseNameZh">,
  locale: Locale,
): { text: string; lang: string | null } {
  if (locale !== "zh") return { text: c.courseNameEn, lang: null };
  if (c.courseNameZh) return { text: c.courseNameZh, lang: null };
  return { text: c.courseNameEn, lang: LOCALE_LANG.en };
}

// A heading template around its `{course}` placeholder, so the name can be
// its own element when it carries a `lang`. A template that has lost the
// placeholder keeps its words and takes the name after them, rather than
// rendering a heading with no class in it.
export function splitTemplate(template: string): [string, string] {
  const parts = template.split("{course}");
  return parts.length === 2 ? [parts[0], parts[1]] : [template, ""];
}

export function seatsLabel(c: ScheduleClass, t: Dict): string {
  switch (c.seatsLabel) {
    case "available":
      return t["card.seats.available"];
    case "few_seats":
      return t["card.seats.few_seats"];
    case "full":
      return t["card.seats.full"];
    default:
      return c.seatsLabel;
  }
}

// A class with no time shows its date alone (§8.1, v1.21) — no empty slot and
// no placeholder.
export function timeLabel(c: ScheduleClass): string | null {
  if (!c.startTime) return null;
  return c.endTime ? `${c.startTime} – ${c.endTime}` : c.startTime;
}

// Where a class sits on the card: the venue and city for an in-person class,
// the locale's word for "online" for an online one. §8.1 nulls both for
// `online`, so this is not a fallback for a missing venue. The venue and city
// themselves are data and stay as the feed gave them.
export function placeLabel(c: ScheduleClass, t: Dict): string {
  if (c.mode === "online") return t["card.online"];
  return [c.venueName, c.city].filter(Boolean).join(", ");
}
