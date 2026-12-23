// SalesProcess (GoHighLevel) form entries that the API import never reads
// (Facebook lead form, Widget form, LinkedIn lead form) -> one history row per
// entry on a person who is already in the CRM. Pure: no network, no database.
// Used by scripts/import-ghl-form-entries.ts.
//
// Why these forms: the all-forms export and the nightly import both skip them.
// The person is usually in the CRM already, but the date, form and campaign of
// each entry is not.
import { normalizePhoneE164 } from "../format/phone.ts";

// Minimal RFC 4180 reader (quoted fields, doubled quotes, CRLF). The exports
// are read once from a private folder; nothing here is persisted.
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const src = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      if (row.some((x) => x !== "")) rows.push(row);
      row = [];
    } else cell += c;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    if (row.some((x) => x !== "")) rows.push(row);
  }
  const [head, ...body] = rows;
  if (!head) return [];
  return body.map((r) =>
    Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])),
  );
}

// "Dec 23rd 2026, 8:17 am" -> ISO string. SalesProcess shows the account's
// time zone, Kuala Lumpur (UTC+8, no daylight saving).
const MONTHS = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
];
export function parseSubmissionDate(raw: string): string | null {
  const m = raw
    .trim()
    .match(
      /^([A-Za-z]{3})[a-z]*\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4}),?\s+(\d{1,2}):(\d{2})\s*(am|pm)$/i,
    );
  if (!m) return null;
  const mon = MONTHS.indexOf(m[1].toLowerCase());
  if (mon < 0) return null;
  let h = Number(m[4]) % 12;
  if (m[6].toLowerCase() === "pm") h += 12;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${m[3]}-${p(mon + 1)}-${p(Number(m[2]))}T${p(h)}:${m[5]}:00+08:00`;
}

// The widget export wraps phones as ="+60 16 ..." so Excel keeps the plus sign.
export function cleanPhone(raw: string): string {
  return raw.replace(/^=?"?/, "").replace(/"$/, "").trim();
}

// Same person if the two names share a word (3+ letters, or any Chinese
// character) or one contains the other. Deliberately loose on spelling and
// strict on "a different name entirely", which is the only case to keep out.
const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
export function namesAgree(a: string, b: string): boolean {
  const wa = words(a);
  const wb = words(b);
  if (!wa.length || !wb.length) return false;
  const ja = wa.join("");
  const jb = wb.join("");
  if (ja.includes(jb) || jb.includes(ja)) return true;
  const cjk = /\p{Script=Han}/u;
  for (const x of wa)
    for (const y of wb) {
      if (x === y && (x.length >= 3 || cjk.test(x))) return true;
      if (x.length >= 4 && y.length >= 4 && (x.includes(y) || y.includes(x)))
        return true;
    }
  const ca = [...ja].filter((c) => cjk.test(c));
  return ca.some((c) => jb.includes(c));
}

export type EntrySource = "facebook" | "widget" | "linkedin" | "allforms";
export type FormEntry = {
  source: EntrySource;
  ref: string; // external_ref, stable across re-runs
  email: string;
  phone: string;
  name: string;
  occurredAt: string;
  formName: string;
};

const clip = (s: string, n: number) =>
  s.length > n ? s.slice(0, n - 1) + "…" : s;
const pathOf = (u: string) => {
  try {
    return new URL(u).pathname;
  } catch {
    return u.slice(0, 80);
  }
};
// A short, stable fingerprint (FNV-1a) for entries that carry no id of their own.
const fingerprint = (s: string) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
};

// customFields reads "<field id> <answer> , <field id> <answer>". The question
// text is not in the export, so only the answers are kept, in field order.
export function facebookAnswers(raw: string): string[] {
  return raw
    .split(" , ")
    .map((part) => part.trim().match(/^[A-Za-z0-9]{20}\s+(.*)$/)?.[1] ?? "")
    .map((a) => a.replace(/\s*"\s*$/, "").trim())
    .filter(Boolean);
}

export function entriesFromFacebook(
  rows: Record<string, string>[],
): FormEntry[] {
  const out: FormEntry[] = [];
  for (const r of rows) {
    const at = parseSubmissionDate(r["Submission Date"] ?? "");
    if (!at || !r["facebookLeadId"]) continue;
    const camp = (r["Campaign"] ?? "").trim();
    out.push({
      source: "facebook",
      ref: `ghl-fb:${r["facebookLeadId"]}`,
      email: (r["email"] ?? "").trim().toLowerCase(),
      phone: cleanPhone(r["phone"] ?? ""),
      name: (
        r["name"] || `${r["firstName"] ?? ""} ${r["lastName"] ?? ""}`
      ).trim(),
      occurredAt: at,
      formName: clip(
        `Facebook lead form: ${(r["facebookFormName"] ?? "").trim()}${camp ? ` | ${camp}` : ""}${
          facebookAnswers(r["customFields"] ?? "").length
            ? ` | Answers: ${facebookAnswers(r["customFields"] ?? "").join("; ")}`
            : ""
        }`,
        600,
      ),
    });
  }
  return out;
}

export function entriesFromWidget(rows: Record<string, string>[]): FormEntry[] {
  const out: FormEntry[] = [];
  for (const r of rows) {
    const at = parseSubmissionDate(r["Submission Date"] ?? "");
    if (!at) continue;
    const email = (r["email"] ?? "").trim().toLowerCase();
    const page = pathOf(r["documentURL"] || r["URL"] || "");
    const camp = (r["Campaign"] ?? "").trim();
    out.push({
      source: "widget",
      ref: `ghl-widget:${fingerprint(`${email}|${at}|${page}`)}`,
      email,
      phone: cleanPhone(r["phone"] ?? ""),
      name: (r["name"] ?? "").trim(),
      occurredAt: at,
      formName: clip(`Widget form: ${page}${camp ? ` | ${camp}` : ""}`, 240),
    });
  }
  return out;
}

// The all-forms export has no form name, only the page and the answers. The
// row says "SalesProcess form" and then whatever answers are filled in.
const cleanCell = (raw: string) =>
  raw
    .replace(/^="?|"$/g, "")
    .replace(/\s+/g, " ")
    .trim();
const junk = (v: string) => v === "" || /^(-|na|n\/a|nil)$/i.test(v);
const ALLFORMS_ANSWERS: [string, string[]][] = [
  ["HRDC", ["Are you applying for HRDC grant?"]],
  ["Company", ["Your company name (Full name based on SSM for HRDC purpose)"]],
  ["Address", ["Company Address"]],
  ["Seats", ["How many pax would you like to sign up?"]],
  [
    "Sessions",
    [
      "Which session(s) would you like to sign up",
      "Sessions",
      "Course Selection",
    ],
  ],
  ["Profession", ["Profession 专业"]],
  ["Industry", ["你来自什么行业"]],
];
export function entriesFromAllForms(
  rows: Record<string, string>[],
): FormEntry[] {
  const out: FormEntry[] = [];
  for (const r of rows) {
    const at = parseSubmissionDate(r["Submission Date"] ?? "");
    if (!at) continue;
    const email = (r["Email"] ?? "").trim().toLowerCase();
    const page = pathOf(r["URL"] ?? "");
    const parts = ["SalesProcess form"];
    for (const [label, cols] of ALLFORMS_ANSWERS) {
      const vals = cols
        .map((c) => cleanCell(r[c] ?? ""))
        .filter((v) => !junk(v));
      if (vals.length) parts.push(`${label}: ${vals.join(" / ")}`);
    }
    if (page) parts.push(`Page: ${page}`);
    const first =
      cleanCell(r["Full Name"] ?? "") || cleanCell(r["Full Name 名字"] ?? "");
    const last = cleanCell(r["Last Name 姓氏"] ?? "");
    out.push({
      source: "allforms",
      ref: `ghl-sp:${fingerprint(`${email}|${at}|${page}|${parts.join("|")}`)}`,
      email,
      phone: cleanPhone(r["Phone Number"] ?? ""),
      name: `${first} ${last}`.trim(),
      occurredAt: at,
      formName: clip(parts.join(" | "), 600),
    });
  }
  return out;
}

export function entriesFromLinkedin(
  rows: Record<string, string>[],
): FormEntry[] {
  const out: FormEntry[] = [];
  for (const r of rows) {
    const d = new Date(
      (r["Submitted at"] ?? "").replace(
        /(\d{1,2}:\d{2}\s*[AP]M)/i,
        "$1 GMT+0800",
      ),
    );
    if (Number.isNaN(d.getTime())) continue;
    const email = (r["Email"] ?? "").trim().toLowerCase();
    out.push({
      source: "linkedin",
      ref: `ghl-li:${fingerprint(`${email}|${d.toISOString()}`)}`,
      email,
      phone: cleanPhone(r["Phone"] ?? ""),
      name: (r["Name"] ?? "").trim(),
      occurredAt: d.toISOString(),
      formName: "LinkedIn lead form",
    });
  }
  return out;
}

export type PersonKey = {
  id: string;
  email_norm: string | null;
  phone_e164: string | null;
  full_name: string;
};

export type EntryTouchpointRow = {
  person_id: string;
  channel: "import";
  form_name: string;
  occurred_at: string;
  is_first_touch: false;
  external_ref: string;
};

// One touchpoint per entry, channel 'import' with no UTM, click id or landing
// page, so no report, ad-lead sweep or source rule reads it as a new Meta
// lead. A person is matched by email, else by phone when the name agrees and
// only one person holds that number. Nobody is created.
export function planEntryTouchpoints(
  entries: FormEntry[],
  people: PersonKey[],
  done: Set<string>,
  // "<person id>|<epoch minute>" of the workshop-form entries the nightly
  // import already copied (external_ref ghl-form:). An all-forms entry that
  // lands on the same person and minute is that same submission.
  datedForms: Set<string> = new Set(),
): { rows: EntryTouchpointRow[]; stats: Record<string, number> } {
  const stats: Record<string, number> = {};
  const bump = (k: string) => (stats[k] = (stats[k] ?? 0) + 1);
  const byEmail = new Map<string, PersonKey>();
  const byPhone = new Map<string, PersonKey[]>();
  for (const p of people) {
    if (p.email_norm) byEmail.set(p.email_norm, p);
    if (p.phone_e164) {
      const l = byPhone.get(p.phone_e164) ?? [];
      l.push(p);
      byPhone.set(p.phone_e164, l);
    }
  }
  const rows: EntryTouchpointRow[] = [];
  const seen = new Set<string>();
  for (const e of entries) {
    bump(`${e.source}: entries read`);
    if (done.has(e.ref) || seen.has(e.ref)) {
      bump(`${e.source}: skip, duplicate or already imported`);
      continue;
    }
    let person = e.email ? byEmail.get(e.email) : undefined;
    let how = "email";
    if (!person && e.phone) {
      const e164 = normalizePhoneE164(e.phone);
      const holders = e164 ? (byPhone.get(e164) ?? []) : [];
      if (holders.length > 1) {
        bump(`${e.source}: skip, phone shared by several people`);
        continue;
      }
      if (holders.length === 1) {
        if (!namesAgree(e.name, holders[0].full_name)) {
          bump(`${e.source}: skip, phone match but a different name`);
          continue;
        }
        person = holders[0];
        how = "phone";
      }
    }
    if (!person) {
      bump(`${e.source}: skip, no person in the CRM`);
      continue;
    }
    if (
      e.source === "allforms" &&
      datedForms.has(
        `${person.id}|${Math.floor(Date.parse(e.occurredAt) / 60000)}`,
      )
    ) {
      bump(`${e.source}: skip, already in the CRM from a dated form`);
      continue;
    }
    seen.add(e.ref);
    rows.push({
      person_id: person.id,
      channel: "import",
      form_name: e.formName,
      occurred_at: e.occurredAt,
      is_first_touch: false,
      external_ref: e.ref,
    });
    bump(`${e.source}: touchpoints (by ${how})`);
  }
  return { rows, stats };
}
