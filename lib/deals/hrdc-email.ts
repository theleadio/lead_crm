import { formatDate } from "../format/date.ts";
import { fromRuns, marksToHtml, plainText } from "./message-marks.ts";

// The HRDC grant email. Staff pick what it asks for and change the fields, or
// edit the message itself before it goes (Mischa, 23 Dec 2026).

// HRD Corp's own titles, by course code (Zixuan, 22 Dec 2026). The applicant
// has to pick this exact title, and our course names differ from it.
export const HRDC_TITLES: Record<string, string> = {
  "10001793155": "Data Science 360",
  "10001792454": "AI Agentic Automation",
  "10001793595": "AI Business Professional",
  "10001796260": "Full Stack 360",
  "10001800254": "Professional AI Engineering",
};

export type HrdcEmailFields = {
  name: string;
  programme: string;
  programmeCode: string;
  // YYYY-MM-DD.
  submitBy: string;
  // YYYY-MM-DD, for the subject. Blank leaves it out.
  trainingDate: string;
  // The class's last day, likewise. Blank for a one-day class.
  trainingEnd: string;
  // The subject as staff edited it, in place of the usual one.
  subject: string | null;
  // Names, as typed. Blank leaves the line out.
  participants: string;
  claudeNote: boolean;
  // What the company is asked to send back: the Grant ID alone when we have
  // the participants already.
  ask: "grant_id" | "details";
  // The whole message as staff edited it, in place of the wording below, with
  // its yellow and bold as in message-marks.ts.
  message: string | null;
};

// "25 & 26 January 2027", as staff write it in the subject. A dash when there
// are days in between.
function longDates(start: string, end: string): string {
  const part = (d: string, o: Intl.DateTimeFormatOptions) =>
    new Date(d).toLocaleDateString("en-GB", { ...o, timeZone: "UTC" });
  const full = (d: string) =>
    part(d, { day: "numeric", month: "long", year: "numeric" });
  if (!end || end <= start) return full(start);
  const first =
    start.slice(0, 4) !== end.slice(0, 4)
      ? full(start)
      : start.slice(0, 7) !== end.slice(0, 7)
        ? part(start, { day: "numeric", month: "long" })
        : part(start, { day: "numeric" });
  const nextDay = Date.parse(end) - Date.parse(start) === 86_400_000;
  return `${first} ${nextDay ? "&" : "–"} ${full(end)}`;
}

// The last day after the first one moves: the class keeps its length. Blank
// for a one-day class.
export function movedEnd(
  oldStart: string,
  oldEnd: string,
  start: string,
): string {
  if (!start || !oldEnd) return "";
  if (!oldStart) return oldEnd > start ? oldEnd : "";
  if (oldEnd <= oldStart) return "";
  const length = Date.parse(oldEnd) - Date.parse(oldStart);
  return new Date(Date.parse(start) + length).toISOString().slice(0, 10);
}

// The usual wording: the course code in yellow, the date in bold.
// `quotationLink` is where the customer opens the quotation when its PDF
// couldn't be fetched to attach. `userGuide`: the course's guide is attached.
export function standardMessage(
  f: HrdcEmailFields,
  quotationLink: string | null = null,
  userGuide = false,
): string {
  const participants = f.participants.trim();
  const code = fromRuns([
    {
      text: `course code - ${f.programmeCode} ${f.programme}.`,
      yellow: true,
      bold: true,
    },
  ]);
  const submitBy = fromRuns([
    {
      text: f.submitBy ? formatDate(f.submitBy) : "…",
      yellow: false,
      bold: true,
    },
  ]);
  const blocks = [
    `Hi ${f.name},`,
    `${
      quotationLink
        ? `Please find attached the programme brochure${userGuide ? " and HRDC user guide" : ""} for your HRD Corp grant application. The quotation is here: ${quotationLink}`
        : `Please find attached the programme brochure${userGuide ? ", quotation and HRDC user guide" : " and quotation"} for your HRD Corp grant application.`
    }
Kindly ensure that you select the correct ${code}`,
    `Please submit your applications by ${submitBy} to allow sufficient time for HRDC approval at least three (3) days before the training date.
The approval timeline is subject to HRDC's review process.`,
    participants && `Participants: ${participants}`,
    f.ask === "grant_id"
      ? "Once submitted, kindly provide the Grant ID for our records."
      : `Once submitted, kindly provide the following details of attendees for our records and coordination:
- Grant ID
- Full Name
- IC Number
- Contact Number
- Email Address`,
    f.claudeNote &&
      `To get the most out of the hands-on sessions, you'll need Claude Desktop installed and an active Claude Pro subscription.
Please note the free plan won't be sufficient for the exercises, so do get this sorted before the workshop.`,
    "Should you require any assistance, feel free to contact us.",
    "Thank you.",
    "Best regards,\nLEAD",
  ].filter((b): b is string => Boolean(b));
  return blocks.join("\n\n");
}

export function hrdcEmail(
  f: HrdcEmailFields,
  quotationLink: string | null = null,
  userGuide = false,
): {
  subject: string;
  text: string;
  html: string;
} {
  const marked = (
    f.message ?? standardMessage(f, quotationLink, userGuide)
  ).replace(/\r\n/g, "\n");
  return {
    subject:
      f.subject ??
      `HRDC | ${f.programme}${f.trainingDate && ` (${longDates(f.trainingDate, f.trainingEnd)})`}`,
    text: plainText(marked),
    // One block in the box's own font, so the customer gets what the box shows.
    html: `<div style="font:14px/1.5 Arial,sans-serif;color:#222">${marksToHtml(marked.trim())}</div>`,
  };
}
