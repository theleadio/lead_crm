import { formatDate } from "../format/date.ts";

// The HRDC grant email. The wording is fixed (Zixuan, 22 Dec 2026); staff
// change the fields only, and see this same text as the preview.

export type HrdcEmailFields = {
  name: string;
  programme: string;
  programmeCode: string;
  // YYYY-MM-DD.
  submitBy: string;
  // Names, as typed. Blank leaves the line out.
  participants: string;
  claudeNote: boolean;
};

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function hrdcEmail(f: HrdcEmailFields): {
  subject: string;
  text: string;
  html: string;
} {
  const participants = f.participants.trim();
  const blocks = [
    `Hi ${f.name},`,
    `Please find attached the programme brochure and quotation for your HRD Corp grant application.
Kindly ensure that you select the correct course code - ${f.programmeCode} ${f.programme}.`,
    `Please submit your applications by ${f.submitBy ? formatDate(f.submitBy) : "…"} to allow sufficient time for HRDC approval at least three (3) days before the training date. The approval timeline is subject to HRDC's review process.`,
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
    subject: `HRD Corp grant application: ${f.programme}`,
    text: blocks.join("\n\n"),
    html: blocks.map((b) => `<p>${esc(b).replace(/\n/g, "<br>")}</p>`).join(""),
  };
}
