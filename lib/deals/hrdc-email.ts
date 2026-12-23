import { formatDate } from "../format/date.ts";

// The HRDC grant email. The wording is fixed (Zixuan, 22 Dec 2026); staff
// change the fields only, and see this same text as the preview.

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
  // Names, as typed. Blank leaves the line out.
  participants: string;
  claudeNote: boolean;
};

// "13 January 2027", as staff write it in the subject.
const longDate = (d: string) =>
  new Date(d).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// `quotationLink` is where the customer opens the quotation when its PDF
// couldn't be fetched to attach.
export function hrdcEmail(
  f: HrdcEmailFields,
  quotationLink: string | null = null,
): {
  subject: string;
  text: string;
  html: string;
} {
  const participants = f.participants.trim();
  const code = `course code - ${f.programmeCode} ${f.programme}.`;
  const submitBy = f.submitBy ? formatDate(f.submitBy) : "…";
  const blocks = [
    `Hi ${f.name},`,
    `${
      quotationLink
        ? `Please find attached the programme brochure for your HRD Corp grant application. The quotation is here: ${quotationLink}`
        : "Please find attached the programme brochure and quotation for your HRD Corp grant application."
    }
Kindly ensure that you select the correct ${code}`,
    `Please submit your applications by ${submitBy} to allow sufficient time for HRDC approval at least three (3) days before the training date.
The approval timeline is subject to HRDC's review process.`,
    participants && `Participants: ${participants}`,
    `Once submitted, kindly provide the following details of attendees for our records and coordination:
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
  return {
    subject: `HRDC | ${f.programme}${f.trainingDate && ` (${longDate(f.trainingDate)})`}`,
    text: blocks.join("\n\n"),
    html: blocks
      .map((b) => `<p>${esc(b).replace(/\n/g, "<br>")}</p>`)
      .join("")
      // Functions, so a "$" in a typed name is not read as a pattern.
      .replace(
        esc(code),
        (s) => `<strong style="background:#ff0;color:#000">${s}</strong>`,
      )
      .replace(
        `applications by ${submitBy}`,
        () => `applications by <strong>${submitBy}</strong>`,
      ),
  };
}
