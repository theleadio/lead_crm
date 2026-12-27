import { db } from "../sql.ts";

// A cap on our calls to WATI's API (27 Dec 2026). WATI's Growth plan allows a
// fixed number of API calls a month (about 10,000; check WATI's own usage
// page), shared with staff sends and WATI's chatbot. When it runs out WATI
// answers 429 to everything, even sends. So every call we make goes through
// guardedFetch:
//  - READS (history, nightly ctwa, template list, pictures and voice) have a
//    monthly budget (WATI_MONTHLY_READ_BUDGET, default 3,000) and a daily cap
//    of twice its daily share. Past either, the read is refused here and
//    nothing is sent to WATI.
//  - AUTOMATION SENDS are never held back by the budget, only by the breaker.
//  - STAFF SENDS (a person pressing Send) are never held back at all: if WATI
//    works again (plan topped up) they go through at once, and the first
//    answer that is not a 429 lifts the pause for everybody.
//  - BREAKER: a 429 sets a pause for every caller at once. If WATI's own words
//    say it is the monthly/usage limit the pause is 1 hour, otherwise 2
//    minutes (a speed limit). The next call after it ends tests again.
// Counts and the breaker live in app_setting (no migration): keys
// wati_calls:YYYY-MM-DD, wati_calls:YYYY-MM and wati_limit. Dates are Malaysia
// time. If the database itself can't be read, the call goes ahead (fail open):
// the cap must never be the reason a staff reply is lost.
//
// Logs and notes carry WATI's words only after phone numbers, tokens and
// emails are masked (safeText).

// "staff": a person pressing Send in the Inbox. Never held back by anything
// here; WATI alone decides. "send": automation sends (sales jobs), held only by
// the breaker. "read": everything else, held by the breaker and the budget.
export type Kind = "read" | "send" | "staff";

export const DEFAULT_MONTHLY_READS = 3_000;
const MONTHLY_PAUSE_MS = 60 * 60_000;
const SPEED_PAUSE_MS = 2 * 60_000;

export class WatiLimited extends Error {
  why: "paused" | "budget";
  constructor(message: string, why: "paused" | "budget") {
    super(message);
    this.why = why;
  }
}

export function readBudget(env: NodeJS.ProcessEnv = process.env) {
  const n = Number(env.WATI_MONTHLY_READ_BUDGET);
  const monthly =
    Number.isFinite(n) && n > 0 ? Math.floor(n) : DEFAULT_MONTHLY_READS;
  return { monthly, daily: Math.ceil((monthly * 2) / 30) };
}

const myt = (d: Date) => new Date(d.getTime() + 8 * 3_600_000).toISOString();
export const dayKey = (d: Date) => `wati_calls:${myt(d).slice(0, 10)}`;
export const monthKey = (d: Date) => `wati_calls:${myt(d).slice(0, 7)}`;
const BREAKER = "wati_limit";

// WATI's words, made safe to store or show.
export function safeText(s: string): string {
  return s
    .replace(/<[^>]*>/g, " ")
    .replace(/Bearer\s+\S+/gi, "[hidden]")
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email hidden]")
    .replace(/[A-Za-z0-9_-]{24,}/g, "[hidden]")
    .replace(/\+?\d[\d\s-]{5,}\d/g, "[number hidden]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

// Monthly/usage limit (hours) or just too fast (minutes)?
export function classify429(text: string): "monthly" | "speed" {
  return /monthly|usage|quota|credit|exceed|limit.*(used|reached)|used up/i.test(
    text,
  )
    ? "monthly"
    : "speed";
}

type Breaker = { until: string; kind: "monthly" | "speed"; text: string };

async function counts(now: Date) {
  const rows = await db()`
    SELECT key, value FROM app_setting
    WHERE key IN (${dayKey(now)}, ${monthKey(now)}, ${BREAKER})`;
  const get = (k: string) =>
    rows.find((r) => r.key === k)?.value as Record<string, unknown> | undefined;
  const n = (o: Record<string, unknown> | undefined, f: string) =>
    Number(o?.[f] ?? 0) || 0;
  return {
    dayRead: n(get(dayKey(now)), "read"),
    monthRead: n(get(monthKey(now)), "read"),
    breaker: get(BREAKER) as Breaker | undefined,
  };
}

// Why a call may not go out right now, or null.
export async function blockedNow(
  kind: Kind,
  now = new Date(),
  env: NodeJS.ProcessEnv = process.env,
  want = 1,
): Promise<WatiLimited | null> {
  if (kind === "staff") return null;
  try {
    const c = await counts(now);
    if (c.breaker && Date.parse(c.breaker.until) > now.getTime())
      return new WatiLimited(
        c.breaker.kind === "monthly"
          ? "WATI's usage limit is reached; WATI is paused until it resets or is topped up"
          : "WATI asked us to slow down; trying again in a few minutes",
        "paused",
      );
    if (kind === "read") {
      const b = readBudget(env);
      if (c.monthRead + want > b.monthly)
        return new WatiLimited(
          "This month's WATI read budget is used up (kept for sending and the chatbot)",
          "budget",
        );
      if (c.dayRead + want > b.daily)
        return new WatiLimited(
          "Today's WATI read budget is used up; it opens again tomorrow",
          "budget",
        );
    }
    return null;
  } catch {
    return null; // fail open
  }
}

export async function addCalls(kind: Kind, n = 1, now = new Date()) {
  if (n <= 0) return;
  if (kind === "staff") kind = "send";
  try {
    for (const key of [dayKey(now), monthKey(now)])
      await db()`
        INSERT INTO app_setting (key, value)
        VALUES (${key}, jsonb_build_object(${kind}::text, ${n}::int))
        ON CONFLICT (key) DO UPDATE
          SET value = jsonb_set(app_setting.value, ARRAY[${kind}::text],
                to_jsonb(COALESCE((app_setting.value ->> ${kind})::int, 0) + ${n}::int)),
              updated_at = now(), version = app_setting.version + 1`;
  } catch {
    /* counting must never break a call */
  }
}

export async function noteRefusal(
  status: number,
  body: string,
  now = new Date(),
): Promise<{ kind: "monthly" | "speed"; text: string } | null> {
  if (status !== 429) return null;
  const text = safeText(body);
  const kind = classify429(text);
  const until = new Date(
    now.getTime() + (kind === "monthly" ? MONTHLY_PAUSE_MS : SPEED_PAUSE_MS),
  ).toISOString();
  try {
    await db()`
      INSERT INTO app_setting (key, value)
      VALUES (${BREAKER}, ${db().json({ until, kind, text })})
      ON CONFLICT (key) DO UPDATE
        SET value = EXCLUDED.value, updated_at = now(),
            version = app_setting.version + 1`;
  } catch {
    /* ignore */
  }
  return { kind, text };
}

async function liftPause() {
  try {
    await db()`
      UPDATE app_setting SET value = jsonb_set(value, '{until}', to_jsonb(now()::text)),
             updated_at = now(), version = version + 1
      WHERE key = ${BREAKER} AND (value ->> 'until')::timestamptz > now()`;
  } catch {
    /* ignore */
  }
}

// Every WATI call goes through here. Throws WatiLimited before calling WATI
// when it must not go out; counts the call; on a 429 starts the pause and
// logs WATI's words (masked).
export async function guardedFetch(
  kind: Kind,
  doFetch: typeof fetch,
  url: string | URL,
  init?: RequestInit,
): Promise<Response> {
  // Off only for tests that fake WATI's 429s (they would trip the shared
  // pause): never set in production.
  if (process.env.WATI_GUARD === "off") return doFetch(url, init);
  const blocked = await blockedNow(kind);
  if (blocked && !(kind === "send" && blocked.why === "budget")) throw blocked;
  const res = await doFetch(url, init);
  await addCalls(kind);
  // WATI answered with something other than "too many": it works, so a pause
  // from earlier no longer holds anybody back.
  if (res.status !== 429 && res.status < 500) await liftPause();
  if (res.status === 429) {
    const body = await res
      .clone()
      .text()
      .catch(() => "");
    const n = await noteRefusal(429, body);
    if (n) console.error(`WATI 429 (${n.kind}): ${n.text || "no text"}`);
  }
  return res;
}

// What staff should be told in the Inbox, or null.
export async function limitNotice(now = new Date()): Promise<string | null> {
  const b = await blockedNow("send", now);
  if (b)
    return (
      b.message +
      ". Pictures, voice and history wait; replies are still tried, and the first one WATI accepts lifts this."
    );
  const r = await blockedNow("read", now);
  return r ? r.message + "." : null;
}
