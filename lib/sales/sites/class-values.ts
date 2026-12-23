import { db } from "../sql.ts";
import { purge } from "./purge.ts";

// Class tokens: {{class:<class code>:<field>}} in a page becomes that CRM
// class's current date, time, venue or price, so a page never carries a typed
// copy that goes stale. Example: {{class:claude-ai-mastery-2026-12-29-en:date}}.
// Published HTML keeps the token; serving fills it in (applyValues), and
// editing the class purges the pages that use it (purgePagesUsingClass).
export const CLASS_FIELDS = [
  "name",
  "date",
  "time",
  "venue",
  "address",
  "city",
  "price",
  "language",
] as const;
export type ClassField = (typeof CLASS_FIELDS)[number];

// The token source, shared with applyValues. Class codes are lowercase words
// joined by hyphens (up to 50 characters).
export const CLASS_TOKEN = "class:[a-z0-9][a-z0-9-]{2,49}:[a-z_]{3,10}";
const CLASS_TOKEN_RE = new RegExp(
  `\\{\\{(class:([a-z0-9][a-z0-9-]{2,49}):([a-z_]{3,10}))\\}\\}`,
  "g",
);

// The class codes a piece of text refers to.
export function classTokenCodes(text: string): string[] {
  const codes = new Set<string>();
  for (const m of text.matchAll(CLASS_TOKEN_RE)) codes.add(m[2]);
  return [...codes];
}

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const parts = (ymd: string) => {
  const [y, m, d] = ymd.slice(0, 10).split("-").map(Number);
  return { y, m, d, dow: new Date(Date.UTC(y, m - 1, d)).getUTCDay() };
};

// "14 - 15 December 2026 (Mon, Tue)", "29 December 2026 (Tue)",
// "30 December 2026 - 2 January 2027 (Wed - Sat)".
export function formatClassDates(start: string, end: string): string {
  const a = parts(start);
  const b = parts(end);
  if (start.slice(0, 10) === end.slice(0, 10))
    return `${a.d} ${MONTHS[a.m - 1]} ${a.y} (${DAYS[a.dow]})`;
  if (a.y === b.y && a.m === b.m)
    return `${a.d} - ${b.d} ${MONTHS[a.m - 1]} ${a.y} (${DAYS[a.dow]}, ${DAYS[b.dow]})`;
  return `${a.d} ${MONTHS[a.m - 1]} ${a.y} - ${b.d} ${MONTHS[b.m - 1]} ${b.y} (${DAYS[a.dow]} - ${DAYS[b.dow]})`;
}

// "9AM - 5PM", "9:30AM - 5PM"; empty when the class has no times.
export function formatClassTime(
  start: string | null,
  end: string | null,
): string {
  const one = (t: string) => {
    const [h, m] = t.split(":").map(Number);
    const hh = h % 12 === 0 ? 12 : h % 12;
    return `${hh}${m ? `:${String(m).padStart(2, "0")}` : ""}${h < 12 ? "AM" : "PM"}`;
  };
  if (start && end) return `${one(start)} - ${one(end)}`;
  return start ? one(start) : "";
}

// "RM3,456" (the price is SST-inclusive, as stored); "RM3,456.50" with sen.
export function formatClassPrice(price: string | number | null): string {
  if (price === null || price === undefined || price === "") return "";
  const n = Number(price);
  if (!Number.isFinite(n)) return "";
  if (n === 0) return "Free";
  const whole = Number.isInteger(n);
  return `RM${n.toLocaleString("en-MY", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 })}`;
}

// The values of every class a page names, keyed "class:<code>:<field>". An
// unknown code gives nothing, which applyValues turns into empty text.
export async function loadClassValues(
  codes: string[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!codes.length) return out;
  const rows = await db()`
    SELECT c.code, c.start_date::text AS start_date, c.end_date::text AS end_date,
           to_char(c.start_time, 'HH24:MI') AS start_time,
           to_char(c.end_time, 'HH24:MI') AS end_time,
           c.language, c.mode, c.venue_name, c.venue_address, c.city,
           coalesce(c.price_myr, co.list_price_myr) AS price, co.name_en, co.name_zh
    FROM class c JOIN course co ON co.id = c.course_id
    WHERE c.code IN ${db()(codes)}`;
  for (const r of rows) {
    const code = r.code as string;
    const zh = r.language === "zh";
    const set = (f: ClassField, v: string | null | undefined) =>
      out.set(`class:${code}:${f}`, v ?? "");
    set("name", (zh && r.name_zh ? r.name_zh : r.name_en) as string);
    set("date", formatClassDates(r.start_date as string, r.end_date as string));
    set(
      "time",
      formatClassTime(
        r.start_time as string | null,
        r.end_time as string | null,
      ),
    );
    set(
      "venue",
      r.mode === "online" ? "Online" : (r.venue_name as string | null),
    );
    set("address", r.venue_address as string | null);
    set("city", r.city as string | null);
    set("price", formatClassPrice(r.price as string | null));
    set("language", zh ? "中文" : "English");
  }
  return out;
}

// After a class is edited: re-serve the live pages that show it.
export async function purgePagesUsingClass(code: string): Promise<void> {
  try {
    const rows = await db()`
      SELECT p.id FROM sales.site_page p
      JOIN sales.page_version v ON v.id = p.active_version_id AND v.status = 'published'
      WHERE v.html LIKE ${`%{{class:${code}:%`}`;
    await purge(rows.map((r) => r.id as string));
  } catch (e) {
    console.error(
      `Purging pages for class ${code} failed: ${e instanceof Error ? e.message : "error"}`,
    );
  }
}

export async function purgePagesUsingClassId(classId: string): Promise<void> {
  try {
    const [c] = await db()`SELECT code FROM class WHERE id = ${classId}`;
    if (c) await purgePagesUsingClass(c.code as string);
  } catch (e) {
    console.error(
      `Purging pages for class failed: ${e instanceof Error ? e.message : "error"}`,
    );
  }
}
