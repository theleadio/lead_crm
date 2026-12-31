// The class onboarding email's wording and layout. No database and no Node
// modules: the class page previews with exactly the code that sends.
import { blanks, designed } from "./onboarding-design.ts";

export type Lang = "en" | "zh";

export type ClassFacts = {
  course: string;
  startDate: string; // YYYY-MM-DD
  endDate: string;
  startTime: string | null; // HH:MM
  endTime: string | null;
  mode: string;
  venueName: string | null;
  venueAddress: string | null;
  onlineUrl: string | null;
  // The class's two links, typed into the boxes on its Onboarding tab.
  whatsapp?: string | null;
  portal?: string | null;
};

export type Wording = { subject: string; body: string };

// What staff still have to write. An email holding it is never sent.
export const TO_FILL = "[[";

const tbc = (v: string | null) => !v?.trim() || /^tbc$/i.test(v.trim());

function day(iso: string, lang: Lang): string {
  return new Intl.DateTimeFormat(lang === "zh" ? "zh-CN" : "en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    weekday: "short",
    timeZone: "UTC",
  }).format(new Date(`${iso}T00:00:00Z`));
}

function clock(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

// What each {{field}} stands for. Empty = the class has no such detail.
export function fields(c: ClassFacts, lang: Lang): Record<string, string> {
  const inPerson = c.mode !== "online";
  const [name, address] = [c.venueName, c.venueAddress].map((v) =>
    tbc(v) ? "" : v!.trim(),
  );
  // An address that already starts with the venue's name isn't said twice.
  const venue = address.toLowerCase().startsWith(name.toLowerCase())
    ? address
    : [name, address].filter(Boolean).join(", ");
  return {
    course: c.course,
    date:
      c.startDate === c.endDate
        ? day(c.startDate, lang)
        : `${day(c.startDate, lang)} – ${day(c.endDate, lang)}`,
    time: c.startTime
      ? c.endTime
        ? `${clock(c.startTime)} – ${clock(c.endTime)}`
        : clock(c.startTime)
      : "",
    venue: inPerson ? venue : "",
    link: c.mode === "in_person" ? "" : (c.onlineUrl?.trim() ?? ""),
    whatsapp: c.whatsapp?.trim() ?? "",
    portal: c.portal?.trim() ?? "",
  };
}

const FIELD_NAME: Record<string, string> = {
  course: "course name",
  date: "date",
  time: "start time",
  venue: "venue",
  link: "joining link",
  whatsapp: "WhatsApp group link",
  portal: "Learning Portal link",
};

// A field, dotted ones too, so another system's {{contact.email}} is caught.
const FIELD = /\{\{\s*([\w.]+)\s*\}\}/g;

// `esc` makes a value safe for where it lands. In a link's query
// ("?email={{email}}") the value is URL-encoded.
export function fill(
  text: string,
  values: Record<string, string>,
  esc: (v: string) => string = (v) => v,
): string {
  return text
    .replace(/([?&][\w-]+=)\{\{\s*email\s*\}\}/g, (_all, query: string) =>
      values.email === undefined
        ? `${query}{{email}}`
        : `${query}${encodeURIComponent(values.email)}`,
    )
    .replace(FIELD, (all, k) =>
      values[k] === undefined ? all : esc(values[k]),
    );
}

// A designed email pasted in as HTML, not plain writing.
export const isHtml = (body: string) => body.trimStart().startsWith("<");

// Why this wording can't go out for this class; empty = it can.
export function problems(w: Wording, c: ClassFacts, lang: Lang): string[] {
  const out: string[] = [];
  if (!w.subject.trim()) out.push("Write a subject.");
  if (!w.body.trim()) out.push("Write the message.");
  const both = `${w.subject}\n${w.body}`;
  if (both.includes(TO_FILL))
    out.push("Replace the parts in [[double brackets]].");
  const values = fields(c, lang);
  const used = new Set([...both.matchAll(FIELD)].map((m) => m[1]));
  for (const k of used) {
    // Filled in per student.
    if (k === "name" || k === "email") continue;
    if (!(k in values)) out.push(`{{${k}}} isn't a field the CRM knows.`);
    else if (!values[k])
      out.push(
        `The message uses {{${k}}}, but this class has no ${FIELD_NAME[k]}. ${k === "whatsapp" || k === "portal" ? "Add it under Class links and save." : "Add it on the Details tab or take the line out."}`,
      );
  }
  return out;
}

const escape = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );

const linked = (s: string) =>
  escape(s).replace(
    /https:\/\/[^\s<]*[^\s<.,;:!?)）。，]/g,
    (url) => `<a href="${url}" style="color:#1d4ed8">${url}</a>`,
  );

// Plain writing to email HTML: blank line = new paragraph, "# " = heading,
// "- " = bullet, https addresses become links.
function htmlBody(text: string): string {
  return text
    .split(/\n\s*\n/)
    .map((block) => {
      let html = "";
      let list: string[] = [];
      let lines: string[] = [];
      const flush = () => {
        if (lines.length)
          html += `<p style="margin:0 0 14px">${lines.join("<br>")}</p>`;
        if (list.length)
          html += `<ul style="margin:0 0 14px;padding-left:20px">${list.map((l) => `<li>${l}</li>`).join("")}</ul>`;
        lines = [];
        list = [];
      };
      for (const line of block.split("\n")) {
        if (line.startsWith("# ")) {
          flush();
          html += `<h2 style="margin:8px 0 10px;font-size:17px">${linked(line.slice(2))}</h2>`;
        } else if (line.startsWith("- ")) {
          if (lines.length) flush();
          list.push(linked(line.slice(2)));
        } else {
          if (list.length) flush();
          lines.push(linked(line));
        }
      }
      flush();
      return html;
    })
    .join("");
}

// The text version of a designed email: links keep their address.
function htmlToText(html: string): string {
  return html
    .replace(/<(head|style|script)\b[\s\S]*?<\/\1>|<!--[\s\S]*?-->/gi, "")
    .replace(
      /<a\b[^>]*\bhref="(https?:[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi,
      "$2 ($1) ",
    )
    .replace(/<li\b[^>]*>/gi, "- ")
    .replace(/<br\s*\/?>|<\/(p|div|h[1-6]|li|tr|ul)>|<hr\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/[ \t]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function render(
  w: Wording,
  c: ClassFacts,
  lang: Lang,
  name: string | null,
  email: string | null = null,
): { subject: string; html: string; text: string } {
  const values: Record<string, string> = {
    ...fields(c, lang),
    name: name?.trim() || (lang === "zh" ? "同学" : "there"),
    email: email?.trim() || "student@example.com",
  };
  // The Learning Portal signs a student in with their address in the link.
  if (
    values.portal.startsWith("https://class.thelead.io/") &&
    !/[?&]email=/.test(values.portal)
  )
    values.portal += `${values.portal.includes("?") ? "&" : "?"}email=${encodeURIComponent(values.email)}`;
  const subject = fill(w.subject, values).replace(/\s+/g, " ").trim();
  if (isHtml(w.body)) {
    const html = fill(w.body, values, escape);
    return { subject, html, text: htmlToText(html) };
  }
  const text = fill(w.body, values).trim();
  return {
    subject,
    text,
    html: `<!DOCTYPE html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head><body style="margin:0;background:#f4f4f5"><table width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f4f4f5"><tr><td align="center" style="padding:24px 8px"><table width="600" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="width:100%;max-width:600px"><tr><td bgcolor="#1c1c1e" style="padding:20px 24px"><img src="https://crm.thelead.io/brand/lead-mark.png" width="40" height="40" alt="LEAD" style="display:block"></td></tr><tr><td style="padding:24px 24px 14px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:24px;color:#333333">${htmlBody(text)}</td></tr></table></td></tr></table></body></html>`,
  };
}

// The starting wording for a course that has none saved yet: the designed
// emails in onboarding-design.ts, with the parts that differ by course or
// venue left in [[ ]].
export function starter(
  lang: Lang,
  mode: string,
  slot: "first" | "second" = "first",
): Wording {
  return designed(lang, slot, blanks(lang), mode === "online");
}
