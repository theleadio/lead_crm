// "LEAD Program Signup 2026" sheet -> CRM seat counts. DRY RUN ONLY for now:
// the script in the sheet (scripts/apps-script/signup-sheet-push.gs) posts one
// tab at a time; this reads the CRM and reports, per class, how the sheet and
// the CRM differ. It writes nothing. An apply mode is deliberately not built
// until Shawn has seen the dry-run numbers (11 Dec).
//
// Sheet rules (its Key tab): green row = confirmed, orange = waiting payment,
// grey = not joining, blue = free, white = nothing yet. A row with no email or
// phone (a companion seat such as "x2") counts in the sheet but cannot be
// matched to a person: it is reported on its own.
//
// Nothing here returns or logs a name, email or phone: counts only (PDPA,
// spec §14; the repo and its CI logs are public).

import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { isValidEmail, normalizeEmail } from "../format/email.ts";
import { db } from "../sql.ts";
import {
  datedLabels,
  matchClass,
  parseLabel,
  readPhone,
  type ClassFact,
  type DatedLabel,
} from "./participants.ts";

// ---- Key ---------------------------------------------------------------------

const digest = (s: string) => createHash("sha256").update(s).digest();

// SIGNUP_SYNC_KEY is its own secret, held only by the sheet's script. Several
// keys may be listed, comma separated, so one can be rotated without a gap.
// Unset or shorter than 16 characters = closed. Never a public key.
export function signupKeys(env: Record<string, string | undefined>): string[] {
  const list = (v: string | undefined) =>
    (v ?? "")
      .split(",")
      .map((k) => k.trim())
      .filter((k) => k.length >= 16);
  const publicKeys = new Set(list(env.PUBLIC_API_KEY));
  return list(env.SIGNUP_SYNC_KEY).filter((k) => !publicKeys.has(k));
}

export function checkSignupKey(
  env: Record<string, string | undefined>,
  presented: string | null,
): "ok" | "bad" | "unconfigured" {
  const keys = signupKeys(env);
  if (keys.length === 0) return "unconfigured";
  const got = digest(presented ?? "");
  let ok = false;
  for (const k of keys) if (timingSafeEqual(digest(k), got)) ok = true;
  return ok ? "ok" : "bad";
}

// ---- Request -----------------------------------------------------------------

export const MAX_TAB_ROWS = 500;
export const COLOURS = [
  "green",
  "orange",
  "grey",
  "blue",
  "none",
  "other",
] as const;
export type Colour = (typeof COLOURS)[number];

export const signupBodySchema = z.object({
  // Must be true for now: there is no apply mode.
  dryRun: z.boolean(),
  tab: z.object({
    gid: z.number().int(),
    name: z.string().min(1).max(200),
    rows: z
      .array(
        z.object({
          name: z.string().max(300).default(""),
          company: z.string().max(300).default(""),
          email: z.string().max(320).default(""),
          phone: z.string().max(100).default(""),
          hrdc: z.boolean().default(false),
          paid: z.boolean().default(false),
          color: z.enum(COLOURS).default("none"),
        }),
      )
      .max(MAX_TAB_ROWS),
  }),
});
export type SignupBody = z.infer<typeof signupBodySchema>;
export type SheetRow = SignupBody["tab"]["rows"][number];

// ---- Tab -> class (pure) -------------------------------------------------------

// A tab is named like a class label: "Full Stack 14-15 Dec (Pen)", "Claude CN:
// 9 Jan". It has no year, so the year is the one (this year, last, next) in
// which exactly one CRM class fits, nearest to today first.
export function classForTab(
  tabName: string,
  classes: ClassFact[],
  today: string,
): { classId: string | null; reason: "ok" | "no_date" | "no_class" } {
  const label = parseLabel(tabName);
  if (!label) return { classId: null, reason: "no_date" };
  const thisYear = Number(today.slice(0, 4));
  const years = [thisYear, thisYear + 1, thisYear - 1];
  for (const y of years) {
    const classDate = `${y}-${String(label.month).padStart(2, "0")}-${String(label.day).padStart(2, "0")}`;
    const dated: DatedLabel = { ...label, classDate };
    const id = matchClass(dated, classes);
    if (id) return { classId: id, reason: "ok" };
  }
  return { classId: null, reason: "no_class" };
}
// Kept so a caller can read a label's year the same way the participant sync does.
export { datedLabels };

// ---- Compare (pure) --------------------------------------------------------------

export type CrmSeat = { personId: string; status: string };

export type TabReport = {
  tab: string;
  classMatched: boolean;
  classMatchProblem: "no_date" | "no_class" | null;
  sheetRows: number;
  sheetByColour: Record<Colour, number>;
  // Rows with no email or phone: counted by colour above, but never matched.
  rowsWithoutContact: number;
  rowsWithoutContactGreen: number;
  // Rows whose email/phone found no one in the CRM.
  peopleNotInCrm: number;
  // Matched people, by what the sheet says and what the CRM holds.
  greenWithSeat: number;
  greenWithoutSeat: number;
  greenSeatNotYetConfirmed: number;
  orangeWithSeat: number;
  orangeWithoutSeat: number;
  greyStillHoldingSeat: number;
  // CRM seats held by people no sheet row matches.
  crmSeatsNotInSheet: number;
  crmSeats: number;
  // The sheet's own "Confirm" number (green rows) and the CRM's confirmed-ish
  // seats, for a side-by-side read.
  sheetConfirm: number;
  crmConfirmed: number;
};

const empty = (): Record<Colour, number> => ({
  green: 0,
  orange: 0,
  grey: 0,
  blue: 0,
  none: 0,
  other: 0,
});

// Statuses that are paid for or attended. `reserved` and `payment_pending` hold
// a seat but are not confirmed.
const CONFIRMED = ["confirmed", "onboarded", "attended", "completed"];

export function compareTab(input: {
  tabName: string;
  rows: SheetRow[];
  classId: string | null;
  problem: "no_date" | "no_class" | null;
  personOf: (row: SheetRow) => string | null;
  seats: CrmSeat[];
}): TabReport {
  const byColour = empty();
  const r: TabReport = {
    tab: input.tabName,
    classMatched: input.classId !== null,
    classMatchProblem: input.problem,
    sheetRows: input.rows.length,
    sheetByColour: byColour,
    rowsWithoutContact: 0,
    rowsWithoutContactGreen: 0,
    peopleNotInCrm: 0,
    greenWithSeat: 0,
    greenWithoutSeat: 0,
    greenSeatNotYetConfirmed: 0,
    orangeWithSeat: 0,
    orangeWithoutSeat: 0,
    greyStillHoldingSeat: 0,
    crmSeatsNotInSheet: 0,
    crmSeats: input.seats.length,
    sheetConfirm: 0,
    crmConfirmed: input.seats.filter((s) => CONFIRMED.includes(s.status))
      .length,
  };
  const seatOf = new Map(input.seats.map((s) => [s.personId, s.status]));
  const seen = new Set<string>();
  const inSheet = new Set<string>();
  for (const row of input.rows) {
    byColour[row.color] += 1;
    const confirmedColour = row.color === "green" || row.color === "blue";
    if (row.color === "green") r.sheetConfirm += 1;
    const hasContact =
      isValidEmail(row.email.trim()) || readPhone(row.phone).text !== null;
    if (!hasContact) {
      r.rowsWithoutContact += 1;
      if (row.color === "green") r.rowsWithoutContactGreen += 1;
      continue;
    }
    const person = input.personOf(row);
    if (!person) {
      r.peopleNotInCrm += 1;
      continue;
    }
    // One person once per class, whatever the number of rows.
    if (seen.has(`${person}|${row.color}`)) continue;
    seen.add(`${person}|${row.color}`);
    inSheet.add(person);
    const status = seatOf.get(person);
    if (confirmedColour) {
      if (status) {
        r.greenWithSeat += 1;
        if (!CONFIRMED.includes(status)) r.greenSeatNotYetConfirmed += 1;
      } else r.greenWithoutSeat += 1;
    } else if (row.color === "orange") {
      if (status) r.orangeWithSeat += 1;
      else r.orangeWithoutSeat += 1;
    } else if (row.color === "grey" && status) r.greyStillHoldingSeat += 1;
  }
  for (const s of input.seats)
    if (!inSheet.has(s.personId)) r.crmSeatsNotInSheet += 1;
  return r;
}

// ---- Dry run (reads the CRM, writes nothing) ------------------------------------

export async function dryRunTab(body: SignupBody): Promise<TabReport> {
  const sql = db();
  const today = new Date().toISOString().slice(0, 10);
  const classes = (await sql`
    SELECT k.id::text AS id, to_char(k.start_date, 'YYYY-MM-DD') AS start_date,
           co.name_en AS course_name, k.code
    FROM class k JOIN course co ON co.id = k.course_id
    WHERE k.status <> 'cancelled'`) as unknown as ClassFact[];
  const match = classForTab(body.tab.name, classes, today);

  const rows = body.tab.rows;
  const email = (x: SheetRow) =>
    isValidEmail(x.email.trim()) ? normalizeEmail(x.email.trim()) : null;
  const phone = (x: SheetRow) => readPhone(x.phone).e164;
  const emails = [...new Set(rows.flatMap((x) => email(x) ?? []))];
  const phones = [...new Set(rows.flatMap((x) => phone(x) ?? []))];
  const found = await sql`
    SELECT id::text AS id, email_norm, phone_e164 FROM person
    WHERE deleted_at IS NULL AND merged_into_id IS NULL
      AND (email_norm = ANY(${emails}::text[]) OR phone_e164 = ANY(${phones}::text[]))`;
  const byEmail = new Map<string, string>();
  const byPhone = new Map<string, string>();
  for (const f of found) {
    if (f.email_norm) byEmail.set(f.email_norm as string, f.id as string);
    if (f.phone_e164) byPhone.set(f.phone_e164 as string, f.id as string);
  }
  const personOf = (x: SheetRow) => {
    const e = email(x);
    const p = phone(x);
    return (e && byEmail.get(e)) || (p && byPhone.get(p)) || null;
  };

  const seats = match.classId
    ? ((await sql`
        SELECT person_id::text AS "personId", status FROM enrolment e
        WHERE e.class_id = ${match.classId}
          AND e.status IN ('reserved','payment_pending','confirmed','onboarded','attended','completed')
          AND (e.status <> 'reserved' OR e.seat_reserved_until > now())`) as unknown as CrmSeat[])
    : [];

  return compareTab({
    tabName: body.tab.name,
    rows,
    classId: match.classId,
    problem: match.classId ? null : (match.reason as "no_date" | "no_class"),
    personOf,
    seats,
  });
}
