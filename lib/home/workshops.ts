// Home's Free workshops section (12 Nov 2026). Free workshops are not CRM
// classes yet (January, after cutover). Their registrations are the GHL form
// submissions that ghl:forms imports as touchpoints named after the form
// (lib/import/ghl-forms.ts), so a workshop is read from its form's name, e.g.
//   ".02 LEAD - AI Vibe Coding Masterclass 18 Nov 2026"
// An earlier version read "| Lead |" campaign names, but those only reach the
// CRM for a contact's first or last ad: 31 people against 157 registrations.
import { writeAudit } from "../audit.ts";
import {
  masksContactDetails,
  PermissionError,
  type Viewer,
} from "../auth/permissions.ts";
import { maskEmail, maskPhone } from "../format/mask.ts";
import { parseWorkshopForm, type WorkshopKey } from "../import/ghl-forms.ts";
import { livePersonSql } from "../reports/ads.ts";
import { COOKIE_TOUCH_REF } from "../public/leads.ts";
import { db, withTransaction } from "../sql.ts";
import { canSeeLeadCounts } from "./service.ts";
import { adTouchSql, organicTouchSql } from "./signup-source.ts";
import { HOME_WINDOW_DAYS, type HomeWorkshop } from "./types.ts";

export type { WorkshopKey };

const WINDOW_DAYS = HOME_WINDOW_DAYS;

type Group = {
  key: WorkshopKey;
  people: Set<string>;
  // People per spelling, to show the most-used one.
  titles: Map<string, Set<string>>;
  forms: Set<string>;
  ad: Set<string>;
  organic: Set<string>;
  // The ad's name, when an ad sign-up carried one.
  adNames: Map<string, string>;
  // Each person's first sign-up for this workshop.
  at: Map<string, Date>;
};

const groupId = (k: WorkshopKey) =>
  `${k.title.toLowerCase()}|${k.language}|${k.date}`;

// Every registration, one group per workshop. The card's count and its list of
// names both come from here, so they cannot differ.
async function workshopGroups(
  wanted: (key: WorkshopKey) => boolean,
): Promise<Map<string, Group>> {
  const sql = db();
  // shortcut: groups in TypeScript over every imported registration (299 on
  // 12 Nov); move into SQL if they pass ~50k.
  // `f` is the person's first visit from the same sign-up, when the browser
  // remembered an earlier one: an ad there counts as an ad.
  const rows = await sql`
    SELECT t.form_name, t.person_id, min(t.occurred_at) AS at,
           bool_or(${adTouchSql(sql)}
                   OR (f.id IS NOT NULL AND ${adTouchSql(sql, "f")})) AS ad,
           bool_or(${organicTouchSql(sql)}) AS organic,
           -- utm_content is the ad's name; a bare number is Meta's ad id.
           (array_agg(t.utm_content ORDER BY t.occurred_at)
              FILTER (WHERE ${adTouchSql(sql)}
                      AND btrim(t.utm_content) !~ '^[0-9]*$'))[1] AS ad_name
    FROM touchpoint t
    JOIN person p ON p.id = t.person_id
    LEFT JOIN touchpoint f
      ON f.external_ref = ${COOKIE_TOUCH_REF} || ' ' || t.id::text
    WHERE (
        (t.channel = 'import' AND t.external_ref LIKE 'ghl-form:%')
        OR (t.channel = 'web_form' AND t.form_name LIKE 'LEAD - %')
      )
      AND ${livePersonSql(sql)}
    GROUP BY t.form_name, t.person_id`;

  const groups = new Map<string, Group>();
  for (const r of rows) {
    const key = parseWorkshopForm(r.form_name as string);
    if (!key || !wanted(key)) continue;
    const id = groupId(key);
    const g: Group = groups.get(id) ?? {
      key,
      people: new Set(),
      titles: new Map(),
      forms: new Set(),
      ad: new Set(),
      organic: new Set(),
      adNames: new Map(),
      at: new Map(),
    };
    const person = r.person_id as string;
    if (r.ad) g.ad.add(person);
    if (r.organic) g.organic.add(person);
    if (r.ad_name && !g.adNames.has(person))
      g.adNames.set(person, r.ad_name as string);
    const at = r.at as Date;
    if (!g.at.has(person) || at < g.at.get(person)!) g.at.set(person, at);
    g.people.add(person);
    g.forms.add(r.form_name as string);
    const spelled = g.titles.get(key.title) ?? new Set<string>();
    spelled.add(person);
    g.titles.set(key.title, spelled);
    groups.set(id, g);
  }
  return groups;
}

const mostUsedTitle = (g: Group) =>
  [...g.titles].sort((a, b) => b[1].size - a[1].size)[0][0];

const sourceOf = (g: Group, id: string): SignupSource =>
  g.ad.has(id) ? "ad" : g.organic.has(id) ? "organic" : "unknown";

// Free workshops dated today to WINDOW_DAYS ahead in Kuala Lumpur (§4), the same
// window as Upcoming classes. Forms whose title differs only in case are one
// workshop; a person who registered twice, or on two of its forms, counts
// once. Registrations are counted over all time: each form is for one date.
export async function upcomingWorkshops(
  viewer: Viewer,
): Promise<HomeWorkshop[]> {
  if (!canSeeLeadCounts(viewer)) throw new PermissionError("person");
  const sql = db();
  const today = new Date().toLocaleDateString("en-CA", {
    timeZone: "Asia/Kuala_Lumpur",
  });
  const last = new Date(Date.parse(`${today}T00:00:00Z`) + WINDOW_DAYS * 864e5)
    .toISOString()
    .slice(0, 10);
  const groups = await workshopGroups((k) => k.date >= today && k.date <= last);

  const goals = new Map(
    (
      await sql`
        SELECT key, (value ->> 'goal')::int AS goal, version FROM app_setting
        WHERE key LIKE ${GOAL_PREFIX + "%"}`
    ).map((r) => [
      r.key as string,
      { goal: r.goal as number, version: Number(r.version) },
    ]),
  );

  // A session question's answer is only in the person's note, under the line
  // "[Web form <name>]" (lib/public/leads.ts). The first sign-up counts.
  const ids = [...new Set([...groups.values()].flatMap((g) => [...g.people]))];
  const notes = await sessionNotes(ids);

  return [...groups.values()]
    .map((g) => {
      const goal = goals.get(workshopGoalKey(g.key));
      return {
        title: mostUsedTitle(g),
        language: g.key.language,
        date: g.key.date,
        signups: g.people.size,
        sources: {
          ad: countFrom(g, "ad"),
          organic: countFrom(g, "organic"),
          unknown: countFrom(g, "unknown"),
        },
        sessions: sessionCounts(g.people, g.forms, notes),
        forms: g.forms.size,
        goal: goal?.goal ?? null,
        goalVersion: goal?.version ?? null,
      };
    })
    .sort(
      (a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title),
    );
}

const countFrom = (g: Group, source: SignupSource) =>
  [...g.people].filter((id) => sourceOf(g, id) === source).length;

async function sessionNotes(ids: string[]): Promise<Map<string, string>> {
  const sql = db();
  const rows = await sql`
    SELECT id, notes FROM person
    WHERE id = ANY(${ids}::uuid[]) AND notes ILIKE '%session%'`;
  return new Map(rows.map((r) => [r.id as string, r.notes as string]));
}

function sessionOf(
  notes: string | undefined,
  forms: Set<string>,
): string | null {
  // Each "[Web form …]" line starts that form's answers.
  for (const block of (notes ?? "").split(/^(?=\[Web form )/m)) {
    if (![...forms].some((f) => block.startsWith(`[Web form ${f}]`))) continue;
    const answer = /session[^:\n]*: *(.+)$/im.exec(block)?.[1].trim();
    if (answer) return answer;
  }
  return null;
}

// "Morning, …" before "Afternoon, …": by start of day, not the alphabet.
const sessionOrder = (l: string) => (/^(morning|上午)/i.test(l) ? 0 : 1);

function sessionCounts(
  people: Set<string>,
  forms: Set<string>,
  notes: Map<string, string>,
): HomeWorkshop["sessions"] {
  const counts = new Map<string, number>();
  for (const id of people) {
    const answer = sessionOf(notes.get(id), forms);
    if (answer) counts.set(answer, (counts.get(answer) ?? 0) + 1);
  }
  return [...counts]
    .map(([label, n]) => ({ label, people: n }))
    .sort(
      (a, b) =>
        sessionOrder(a.label) - sessionOrder(b.label) ||
        a.label.localeCompare(b.label),
    );
}

export type SignupSource = "ad" | "organic" | "unknown";

export type WorkshopSignup = {
  id: string;
  fullName: string;
  // Masked for the roles the People list masks them for (§6 footnote ¹).
  email: string | null;
  phone: string | null;
  session: string | null;
  source: SignupSource;
  adName: string | null;
  signedUpAt: Date;
};

// The people behind one card's count, newest sign-up first. Null when nobody
// has registered for that workshop.
export async function workshopSignups(
  viewer: Viewer,
  want: WorkshopKey,
): Promise<{ title: string; people: WorkshopSignup[] } | null> {
  if (!canSeeLeadCounts(viewer)) throw new PermissionError("person");
  const id = groupId(want);
  const g = (await workshopGroups((k) => groupId(k) === id)).get(id);
  if (!g) return null;
  const sql = db();
  const ids = [...g.people];
  const notes = await sessionNotes(ids);
  const rows = await sql`
    SELECT id, full_name, email, phone, phone_e164 FROM person
    WHERE id = ANY(${ids}::uuid[])`;
  const masked = masksContactDetails(viewer.role);
  const people = rows.map((r) => {
    const email = r.email as string | null;
    const phone = (r.phone_e164 ?? r.phone) as string | null;
    return {
      id: r.id as string,
      fullName: r.full_name as string,
      email: masked ? maskEmail(email) : email,
      phone: masked ? maskPhone(phone) : phone,
      session: sessionOf(notes.get(r.id as string), g.forms),
      source: sourceOf(g, r.id as string),
      adName: g.adNames.get(r.id as string) ?? null,
      signedUpAt: g.at.get(r.id as string)!,
    };
  });
  people.sort((a, b) => b.signedUpAt.getTime() - a.signedUpAt.getTime());
  return { title: mostUsedTitle(g), people };
}

// Sign-up goals (Zixuan, 12 Nov 2026). Free workshops have no table of their
// own until they become classes (January), so each goal is an app_setting
// row keyed by the workshop the way upcomingWorkshops groups it. A form
// renamed to a new title or date is a new workshop and starts without a goal.
// shortcut: per-event data in the settings table; move goals to class capacity
// when free workshops become classes, then delete these rows.
const GOAL_PREFIX = "workshop_goal:";

export function workshopGoalKey(k: WorkshopKey): string {
  return `${GOAL_PREFIX}${k.title.toLowerCase()}|${k.language}|${k.date}`;
}

// Zixuan, 12 Nov: management (the boss), marketing and operations set goals.
export function canSetWorkshopGoal(viewer: Viewer): boolean {
  return ["super_admin", "management", "marketing", "operations"].includes(
    viewer.role,
  );
}

export type SetGoalResult =
  | { ok: true; goal: number; version: number }
  | { ok: false; reason: "conflict" };

// `version` is the goal's version as the screen saw it, null when it saw no
// goal. Someone else's change in between is refused, not overwritten (§7).
export async function setWorkshopGoal(
  viewer: Viewer,
  input: WorkshopKey & { goal: number; version: number | null },
): Promise<SetGoalResult> {
  if (!canSetWorkshopGoal(viewer)) throw new PermissionError("settings");
  if (!Number.isInteger(input.goal) || input.goal < 1 || input.goal > 10000)
    throw new RangeError("goal must be a whole number from 1 to 10000");
  const key = workshopGoalKey(input);

  return withTransaction(async () => {
    const sql = db();
    const [before] = await sql`
      SELECT (value ->> 'goal')::int AS goal, version FROM app_setting
      WHERE key = ${key} FOR UPDATE`;
    const seen = before ? Number(before.version) : null;
    if (seen !== input.version) return { ok: false, reason: "conflict" };

    const [after] = before
      ? await sql`
          UPDATE app_setting
          SET value = ${sql.json({ goal: input.goal })}, updated_by = ${viewer.id},
              updated_at = now()
          WHERE key = ${key} RETURNING version`
      : await sql`
          INSERT INTO app_setting (key, value, created_by, updated_by)
          VALUES (${key}, ${sql.json({ goal: input.goal })}, ${viewer.id}, ${viewer.id})
          RETURNING version`;

    await writeAudit({
      userId: viewer.id,
      action: before ? "update" : "create",
      entity: "workshop_goal",
      entityId: null,
      before: before ? { key, goal: before.goal } : null,
      after: { key, goal: input.goal },
    });
    return { ok: true, goal: input.goal, version: Number(after.version) };
  });
}
