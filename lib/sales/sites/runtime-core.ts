// Pure logic of public/site/runtime.js (no DOM). scripts/build-runtime.ts strips
// the types and inlines this file, so keep imports single-line and relative.
// Attribution rules mirror lib/crm/attribution.ts.
import { COPY } from "./runtime-copy.ts";

export type Lang = "en" | "zh";
export const langOf = (l: string | null | undefined): Lang =>
  /^zh/i.test(l ?? "") ? "zh" : "en";
export const t = (lang: Lang, k: string): string =>
  COPY[lang][k] ?? COPY.en[k] ?? k;

// ---- attribution cookies ----
export const FIRST = "lead_first_touch";
export const LAST = "lead_last_touch";
const KEYS: [string, string, number][] = [
  ["utmSource", "utm_source", 200],
  ["utmMedium", "utm_medium", 200],
  ["utmCampaign", "utm_campaign", 200],
  ["utmContent", "utm_content", 200],
  ["utmTerm", "utm_term", 200],
  ["gclid", "gclid", 200],
  ["fbclid", "fbclid", 500],
  ["gbraid", "gbraid", 200],
  ["wbraid", "wbraid", 200],
  ["liFatId", "li_fat_id", 200],
  ["ttclid", "ttclid", 200],
];
const KEEP = /^(utm_[a-z]+|gclid|fbclid|gbraid|wbraid|li_fat_id|ttclid)$/;

export function trimUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    u.username = "";
    u.password = "";
    u.hash = "";
    for (const k of [...u.searchParams.keys()])
      if (!KEEP.test(k)) u.searchParams.delete(k);
    return u.toString().slice(0, 500);
  } catch {
    return null;
  }
}

export function touchFrom(
  href: string,
  referrer: string | null,
  now: Date,
): Record<string, string | null> {
  let q = new URLSearchParams();
  try {
    q = new URL(href).searchParams;
  } catch {}
  const o: Record<string, string | null> = {};
  for (const [name, param, max] of KEYS)
    o[name] = (q.get(param) ?? "").trim().slice(0, max) || null;
  o.landingUrl = trimUrl(href);
  o.referrer = trimUrl(referrer);
  o.occurredAt = now.toISOString();
  return o;
}

export const hasCampaign = (o: Record<string, string | null>): boolean =>
  KEYS.some(([n]) => !!o[n]);

// Same tolerance as the CRM's parseTouch: JSON first, percent-decoded JSON second.
export function readable(raw: string | null | undefined): boolean {
  if (!raw) return false;
  for (const f of [(s: string) => s, decodeURIComponent]) {
    try {
      const o = JSON.parse(f(raw));
      if (o && typeof o === "object" && typeof o.occurredAt === "string")
        return true;
    } catch {}
  }
  return false;
}

export function touchCookie(
  name: string,
  value: string,
  secure: boolean,
): string {
  return [
    `${name}=${value}`,
    "Path=/",
    `Max-Age=${90 * 86400}`,
    "SameSite=Lax",
    ...(secure ? ["Secure"] : []),
  ].join("; ");
}

// Cookie lines to write for this arrival. Nothing unless the URL carries a UTM
// param or click id; the first touch is never replaced; the last always is.
export function cookiesToWrite(
  existingFirst: string | null | undefined,
  href: string,
  referrer: string | null,
  now: Date,
): string[] {
  const arrival = touchFrom(href, referrer, now);
  if (!hasCampaign(arrival)) return [];
  const v = encodeURIComponent(JSON.stringify(arrival));
  const secure = /^https:/i.test(href);
  const out = [touchCookie(LAST, v, secure)];
  if (!readable(existingFirst)) out.unshift(touchCookie(FIRST, v, secure));
  return out;
}

export function cookieValue(all: string, name: string): string | null {
  for (const p of all.split(";")) {
    const i = p.indexOf("=");
    if (i > 0 && p.slice(0, i).trim() === name) return p.slice(i + 1).trim();
  }
  return null;
}

// ---- settings (untrusted JSON from data-settings) ----
export type CustomKind = "text" | "choice" | "multi" | "address" | "pax";
export type CustomField = {
  key: string;
  label: string;
  kind: CustomKind;
  options: string[];
  required: boolean;
};
export type FormSettings = {
  fields: string[];
  askCompany: boolean;
  classCode: string;
  // Order blocks: every class on offer (one entry for a single-class block).
  classCodes: string[];
  // Order blocks only: "table" shows the intakes as a ticket table with an order summary.
  table?: boolean;
  coupon?: boolean;
  // Order blocks only: people each intake covers (1 or 2), same order as classCodes.
  seats?: number[];
  // Order blocks only: 2-pax price per class (MYR, SST included), null where none.
  pair?: (number | null)[];
  // Order blocks only: the buyer picks any number of people up to the seats
  // left, each at the full price (the 2-pax price still wins for 2).
  many?: boolean;
  // Order blocks only: one display name per class, in the same order as classCodes.
  labels?: string[];
  ticketLabel?: string;
  feeLabel?: string;
  note?: string;
  custom: CustomField[];
};
const OPTIONAL = ["company", "jobTitle", "message"];
const KINDS = ["text", "choice", "multi", "address", "pax"];
const isStr = (v: unknown, max: number): v is string =>
  typeof v === "string" && v.length > 0 && v.length <= max;

// Extra questions: anything malformed is dropped, never trusted.
export function parseCustom(raw: unknown): CustomField[] {
  if (!Array.isArray(raw)) return [];
  const out: CustomField[] = [];
  for (const f of raw.slice(0, 10)) {
    if (!f || typeof f !== "object") continue;
    const o = f as Record<string, unknown>;
    if (
      typeof o.key !== "string" ||
      !/^[a-z][a-zA-Z0-9]{0,29}$/.test(o.key) ||
      !isStr(o.label, 120) ||
      !KINDS.includes(o.kind as string)
    )
      continue;
    const options = Array.isArray(o.options)
      ? o.options.filter((x): x is string => isStr(x, 100)).slice(0, 20)
      : [];
    if ((o.kind === "choice" || o.kind === "multi") && !options.length)
      continue;
    out.push({
      key: o.key,
      label: o.label,
      kind: o.kind as CustomKind,
      options,
      required: o.required === true,
    });
  }
  return out;
}

export function parseSettings(
  raw: string | null | undefined,
  kind: "form" | "order",
): FormSettings | null {
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(raw ?? "");
  } catch {
    return null;
  }
  if (!o || typeof o !== "object" || Array.isArray(o)) return null;
  const custom = parseCustom(o.custom);
  if (kind === "order") {
    if (typeof o.askCompany !== "boolean") return null;
    const many = Array.isArray(o.classCodes) && o.classCodes.length > 0;
    const codes = many ? (o.classCodes as unknown[]) : [o.classCode];
    // With several intakes, an empty code is an intake that has no CRM class yet
    // ("not open yet"); it must not hide the intakes that do. A single code must be real.
    const okCode = (c: unknown) =>
      many ? typeof c === "string" && c.length <= 60 : isStr(c, 60);
    if (codes.length > 12 || !codes.every(okCode)) return null;
    const seats =
      Array.isArray(o.seats) &&
      o.seats.length === codes.length &&
      o.seats.every((x) => x === 1 || x === 2)
        ? (o.seats as number[])
        : undefined;
    // A 2-pax price is shown only; the server reads it from the published page.
    const pair = Array.isArray(o.pairPriceMyr)
      ? codes.map((_, i) => {
          const v = (o.pairPriceMyr as unknown[])[i];
          const n =
            typeof v === "string" && /^\d{1,6}(\.\d{1,2})?$/.test(v)
              ? Number(v)
              : NaN;
          return seats?.[i] === 2 || !(n > 0) ? null : n;
        })
      : [];
    const labels = Array.isArray(o.labels)
      ? o.labels.filter((x): x is string => isStr(x, 200)).slice(0, 12)
      : [];
    return {
      fields: o.askCompany ? ["company"] : [],
      askCompany: o.askCompany,
      classCode: codes[0] as string,
      classCodes: codes as string[],
      ...(o.layout === "table" ? { table: true } : {}),
      ...(labels.length === codes.length ? { labels } : {}),
      ...(isStr(o.ticketLabel, 40) ? { ticketLabel: o.ticketLabel } : {}),
      ...(isStr(o.feeLabel, 40) ? { feeLabel: o.feeLabel } : {}),
      ...(isStr(o.note, 200) ? { note: o.note } : {}),
      ...(o.coupon === true ? { coupon: true } : {}),
      ...(seats?.includes(2) ? { seats } : {}),
      ...(pair.some((x) => x !== null) ? { pair } : {}),
      ...(o.manyPax === true ? { many: true } : {}),
      custom,
    };
  }
  if (!Array.isArray(o.fields)) return null;
  return {
    fields: o.fields.filter((f: unknown) => OPTIONAL.includes(f as string)),
    askCompany: false,
    classCode: "",
    classCodes: [],
    custom,
  };
}

// ---- request / response ----
export type Values = Record<string, string>;
export type Companion = { fullName: string; email: string; phone: string };
export type Extra = {
  answers?: Record<string, string | string[]>;
  classCode?: string;
  couponCode?: string;
  companion?: Companion;
  // Everyone after the buyer on a many-people order (the first is `companion`
  // when only that one is sent).
  companions?: Companion[];
  pax?: number;
  // A company paying: its e-invoice details, and whether the contact person
  // also takes a seat (false = `companions` lists every attendee).
  billing?: Record<string, string>;
  attending?: boolean;
};

// Group rules of the class (pax-rules.ts), as /api/site/class sends them.
export type PaxRule = { maxPax: number; offMyr: number[] };

// How many people the picker offers: paxChoices, held to the class's rule on a
// many-people block.
export function paxMax(
  s: Pick<FormSettings, "classCodes" | "seats" | "pair" | "many">,
  classCode: string,
  seatsLeft: number | null,
  rule: PaxRule | null,
): number {
  const n = paxChoices(s, classCode, seatsLeft);
  return s.many && rule ? Math.max(1, Math.min(n, rule.maxPax)) : n;
}

// What n pax pay (SST included): the sum register.ts charges. `off` is the
// group discount on the whole order.
export function paxTotals(
  price: number | null,
  pair: number | null,
  pax: number,
  rule: PaxRule | null,
  many = false,
): { gross: number; off: number; total: number } | null {
  const line = ticketLine(price, pair, pax, many);
  if (line.total === null) return null;
  const gross = line.total;
  const each =
    many && pax > 1 && !(pax === 2 && pair !== null) && price !== null
      ? (rule?.offMyr[pax - 1] ?? 0)
      : 0;
  const off =
    each > 0 && price !== null && each < price
      ? (Math.round(each * 100) * pax) / 100
      : 0;
  return { gross, off, total: Math.round((gross - off) * 100) / 100 };
}

// What an applied coupon takes off an amount (Stripe works out the real figure).
export function couponOff(
  gross: number,
  c: { percentOff: number | null; amountOffSen: number | null },
): number {
  return c.percentOff !== null
    ? Math.round((gross * 100 * c.percentOff) / 100) / 100
    : Math.min(gross, (c.amountOffSen ?? 0) / 100);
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
// "16–17 January 2027", "9 January 2027 (Sat)", "2027年1月9日（周六）" from the
// feed's YYYY-MM-DD dates; "" when they are not dates.
export function classDates(lang: Lang, start: string, end: string): string {
  const parse = (v: string) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
    return m ? { y: +m[1], m: +m[2], d: +m[3] } : null;
  };
  const a = parse(start);
  const b = parse(end) ?? a;
  if (!a || !b) return "";
  const one = a.y === b.y && a.m === b.m && a.d === b.d;
  const day = new Date(Date.UTC(a.y, a.m - 1, a.d)).getUTCDay();
  if (lang === "zh") {
    const from = `${a.y}年${a.m}月${a.d}日`;
    if (one) return `${from}（周${"日一二三四五六"[day]}）`;
    return a.y === b.y && a.m === b.m
      ? `${a.y}年${a.m}月${a.d}–${b.d}日`
      : `${from}–${b.y === a.y ? "" : `${b.y}年`}${b.m}月${b.d}日`;
  }
  const full = (x: { y: number; m: number; d: number }) =>
    `${x.d} ${MONTHS[x.m - 1]} ${x.y}`;
  if (one)
    return `${full(a)} (${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][day]})`;
  return a.y === b.y && a.m === b.m
    ? `${a.d}–${full(b)}`
    : `${a.d} ${MONTHS[a.m - 1]}${a.y === b.y ? "" : ` ${a.y}`} – ${full(b)}`;
}

// The most people one order can hold, as the server's MAX_PAX (model.ts).
export const MAX_PAX = 50;
// The number of people a link asks for (?pax=2); anything else is 1. The picker
// still caps it at what the intake offers.
export function askedPax(search: string): number {
  const n = Number(new URLSearchParams(search).get("pax"));
  return Number.isInteger(n) && n > 1 && n <= MAX_PAX ? n : 1;
}
// The class a website class card asks for (?class=<code>), or "" when there is none.
export function askedClass(search: string): string {
  const c = new URLSearchParams(search).get("class") ?? "";
  return /^[A-Za-z0-9-]{1,60}$/.test(c) ? c : "";
}
// A landing page's link to a payment page or the HRDC form, with that class
// added; null for any other link. The rest of the link's query is kept.
export function classLink(
  href: string,
  base: string,
  code: string,
): string | null {
  if (href.startsWith("#")) return null; // a jump within this page
  let u: URL;
  try {
    u = new URL(href, base);
  } catch {
    return null;
  }
  const ours =
    u.host === new URL(base).host || /(^|\.)thelead\.io$/.test(u.hostname);
  if (!code || !ours || !/(-payment|^\/hrdc)\/?$/.test(u.pathname)) return null;
  // A button for one date names its own class: that one wins.
  if (u.searchParams.get("class")) return null;
  u.searchParams.set("class", code);
  return u.href;
}
// How many people the picker offers for an intake: 2 where only a 2-pax price
// is offered; on a many-people block the seats left (when the feed says),
// never more than MAX_PAX; otherwise 1.
export function paxChoices(
  s: Pick<FormSettings, "classCodes" | "seats" | "pair" | "many">,
  classCode: string,
  seatsLeft: number | null,
): number {
  const i = s.classCodes.indexOf(classCode);
  if (i < 0 || s.seats?.[i] === 2) return 1;
  if (s.many) {
    const left =
      seatsLeft !== null && Number.isFinite(seatsLeft)
        ? Math.floor(seatsLeft)
        : MAX_PAX;
    return Math.max(1, Math.min(left, MAX_PAX));
  }
  return pairFor(s, classCode) !== null && (seatsLeft ?? 2) >= 2 ? 2 : 1;
}

// The picked intake's 2-pax price, or null when it offers none.
export function pairFor(
  s: Pick<FormSettings, "classCodes" | "pair">,
  classCode: string,
): number | null {
  const i = s.classCodes.indexOf(classCode);
  return i >= 0 ? (s.pair?.[i] ?? null) : null;
}
// One ticket row: how many people and what they pay (SST included). 2 pax
// pays the intake's 2-pax price, shown only once 2 is picked; otherwise the
// class price for one.
// On a many-people block, more than 1 (other than 2 at a 2-pax price) pays
// the class price once per person.
export function ticketLine(
  price: number | null,
  pair: number | null,
  pax: number,
  many = false,
): { qty: number; total: number | null } {
  if (pax === 2 && pair !== null) return { qty: 2, total: pair };
  if (many && pax > 1)
    return {
      qty: pax,
      total: price === null ? null : Math.round(price * 100 * pax) / 100,
    };
  return { qty: 1, total: price };
}
// People the picked intake covers: 2 for a two-person ticket, or for 2 pax
// chosen where a 2-pax price is offered; the number picked on a many-people
// block; otherwise 1.
export function seatsFor(
  s: Pick<FormSettings, "classCodes" | "seats" | "pair" | "many">,
  classCode: string,
  pax = 1,
): number {
  const i = s.classCodes.indexOf(classCode);
  if (i >= 0 && s.seats?.[i] === 2) return 2;
  if (i < 0) return 1;
  if (pax === 2 && pairFor(s, classCode) !== null) return 2;
  return s.many && Number.isInteger(pax) && pax > 1 && pax <= MAX_PAX ? pax : 1;
}
export function buildPayload(
  s: FormSettings,
  ids: {
    pageId: string;
    formId: string;
    idempotencyKey: string;
    landingUrl: string;
    referrer: string;
  },
  v: Values,
  consent: boolean,
  captchaToken?: string,
  extra: Extra = {},
): Record<string, unknown> {
  const p: Record<string, unknown> = {
    ...ids,
    fullName: v.fullName ?? "",
    email: v.email ?? "",
    phone: v.phone ?? "",
    consentMarketing: consent,
  };
  if (s.fields.includes("company")) p.companyName = v.companyName ?? "";
  if (s.fields.includes("jobTitle")) p.jobTitle = v.jobTitle ?? "";
  if (s.fields.includes("message")) p.message = v.message ?? "";
  if (captchaToken) p.captchaToken = captchaToken;
  // Only answers to questions this block really asks; the server checks them again.
  if (s.custom.length && extra.answers) {
    const a: Record<string, string | string[]> = {};
    for (const f of s.custom)
      if (f.key in extra.answers) a[f.key] = extra.answers[f.key];
    p.answers = a;
  }
  if (
    extra.classCode &&
    s.classCodes.length > 1 &&
    s.classCodes.includes(extra.classCode)
  )
    p.classCode = extra.classCode;
  if (extra.couponCode && s.coupon)
    p.couponCode = extra.couponCode.slice(0, 40);
  // A two-person ticket sends the second participant; the server checks it again.
  const picked = p.classCode ? String(p.classCode) : s.classCodes[0];
  const people = seatsFor(s, picked, extra.pax);
  const fixedTwo = s.seats?.[s.classCodes.indexOf(picked)] === 2;
  if (people > 1 && !fixedTwo) p.pax = people;
  const cut = (c: Companion): Companion => ({
    fullName: c.fullName.slice(0, 200),
    email: c.email.slice(0, 320),
    phone: c.phone.slice(0, 50),
  });
  const others = extra.companions ?? (extra.companion ? [extra.companion] : []);
  // Only a company's contact person can pay without coming.
  const attending = !extra.billing || fixedTwo || extra.attending !== false;
  if (extra.billing) {
    p.billing = extra.billing;
    p.attending = attending;
  }
  const extras = attending ? people - 1 : people;
  if (extras >= 1 && others.length) {
    p.companion = cut(others[0]);
    if (extras > 1) p.companions = others.slice(0, extras).map(cut);
  }
  return p;
}

export type Outcome =
  | {
      kind: "text";
      text: string;
      ok: boolean;
      fields?: Record<string, string>;
      whatsapp?: string;
    }
  // value: the order's amount in MYR (checkout only), for InitiateCheckout.
  | { kind: "go"; url: string; value?: number }
  // The card form inside the page (Stripe embedded Checkout).
  | {
      kind: "embed";
      clientSecret: string;
      publishableKey: string;
      uiMode: "embedded_page" | "embedded" | "elements";
      value?: number;
    };

const STRIPE = "https://checkout.stripe.com/";
const RESULTS = [
  "full",
  "closed",
  "already_enrolled",
  "hrdc_contact",
  "coupon_invalid",
];
const WA = /^https:\/\/wa\.me\/\d+$/;
const obj = (b: unknown): Record<string, unknown> =>
  b && typeof b === "object" ? (b as Record<string, unknown>) : {};

// 200 from /api/site/form. A step target arrives as a same-origin path.
export function formSuccess(lang: Lang, body: unknown): Outcome {
  const a = obj(obj(body).after);
  if (
    a.kind === "url" &&
    typeof a.url === "string" &&
    a.url.startsWith("https://")
  )
    return { kind: "go", url: a.url };
  if (
    a.kind === "step" &&
    typeof a.path === "string" &&
    /^\/(?!\/)[^\\\s\x00-\x1f]*$/.test(a.path)
  )
    return { kind: "go", url: a.path };
  if (a.kind === "message" && typeof a.text === "string" && a.text)
    return { kind: "text", ok: true, text: a.text };
  return { kind: "text", ok: true, text: t(lang, "success") };
}

// 200 from /api/site/checkout: only a Stripe Checkout URL is followed.
export function checkoutSuccess(lang: Lang, body: unknown): Outcome {
  const b = obj(body);
  const value =
    typeof b.value === "number" && Number.isFinite(b.value) && b.value >= 0
      ? { value: b.value }
      : {};
  const e = obj(b.embedded);
  if (
    typeof e.clientSecret === "string" &&
    /^cs_(test|live)_[A-Za-z0-9_]+$/.test(e.clientSecret) &&
    typeof e.publishableKey === "string" &&
    /^pk_(test|live)_[A-Za-z0-9]+$/.test(e.publishableKey) &&
    (e.uiMode === "embedded_page" ||
      e.uiMode === "embedded" ||
      e.uiMode === "elements")
  )
    return {
      kind: "embed",
      clientSecret: e.clientSecret,
      publishableKey: e.publishableKey,
      uiMode: e.uiMode,
      ...value,
    };
  if (typeof b.redirect === "string" && b.redirect.startsWith(STRIPE))
    return { kind: "go", url: b.redirect, ...value };
  if (typeof b.result === "string" && RESULTS.includes(b.result)) {
    return {
      kind: "text",
      ok: b.result === "already_enrolled" || b.result === "hrdc_contact",
      text: t(lang, b.result),
    };
  }
  return failure(lang, 502, {});
}

export function failure(lang: Lang, status: number, body: unknown): Outcome {
  const b = obj(body);
  if (status === 429)
    return { kind: "text", ok: false, text: t(lang, "limited") };
  if (
    status === 409 &&
    b.error === "already_registered" &&
    typeof b.message === "string"
  )
    return { kind: "text", ok: false, text: b.message };
  if (status === 400 && b.error === "captcha")
    return { kind: "text", ok: false, text: t(lang, "captcha") };
  if (status === 400 && b.error === "invalid") {
    const fields: Record<string, string> = {};
    for (const k of Object.keys(obj(b.fields))) fields[k] = t(lang, "invalid");
    return { kind: "text", ok: false, text: t(lang, "checkFields"), fields };
  }
  const wa =
    typeof b.whatsapp === "string" && WA.test(b.whatsapp)
      ? b.whatsapp
      : undefined;
  return {
    kind: "text",
    ok: false,
    text: t(lang, "unavailable"),
    whatsapp: wa,
  };
}

// ---- popups, animation, button actions ----
export type PopupState = {
  touch: boolean;
  elapsedSec: number;
  exitIntent: boolean;
  seen: boolean;
  delaySec: number;
};
// Button-triggered popups open only through their button. Exit intent never fires on touch.
export function popupShouldOpen(trigger: string, s: PopupState): boolean {
  if (s.seen) return false;
  if (trigger === "timer") return s.elapsedSec >= s.delaySec;
  if (trigger === "exit") return !s.touch && s.exitIntent;
  return false;
}

export type Target = {
  kind: "scroll" | "nav" | "popup" | "none";
  value?: string;
};
// "form"/"next"/"url" hrefs are already correct in the markup; only popup needs JS.
export function buttonTarget(
  action: string | null | undefined,
  ctx: { popupIds: string[] },
): Target {
  const a = action ?? "";
  if (a === "form")
    return { kind: "scroll", value: '[data-lead="form"],[data-lead="order"]' };
  if (a === "next" || a === "url") return { kind: "nav" };
  if (a.startsWith("popup:")) {
    const id = a.slice(6);
    return ctx.popupIds.includes(id)
      ? { kind: "popup", value: id }
      : { kind: "none" };
  }
  return { kind: "none" };
}

export const animEnabled = (
  hasObserver: boolean,
  reducedMotion: boolean,
): boolean => hasObserver && !reducedMotion;

export function countdownParts(
  to: string,
  nowMs: number,
): { done: boolean; d: number; h: number; m: number; s: number } {
  const ms = Date.parse(to) - nowMs;
  if (!isFinite(ms) || ms <= 0) return { done: true, d: 0, h: 0, m: 0, s: 0 };
  const x = Math.floor(ms / 1000);
  return {
    done: false,
    d: Math.floor(x / 86400),
    h: Math.floor((x % 86400) / 3600),
    m: Math.floor((x % 3600) / 60),
    s: x % 60,
  };
}
