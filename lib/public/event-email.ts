// The confirmation email a visitor gets right after signing up for a free
// event. Sent from the web request (not the automations job, which GitHub can
// run hours late). Wording is fixed here: nothing the visitor typed goes into
// it, so the public form can't be used to send someone their own text.
import { parseWorkshopForm } from "../import/ghl-forms.ts";

const VENUE = "AI365 Space, Oval Damansara, 685 Jalan Damansara, TTDI, KL";

const SESSIONS = [
  { label: "Morning, 10AM–12PM", start: "100000", end: "120000" },
  { label: "Afternoon, 3PM–5PM", start: "150000", end: "170000" },
];

// One entry per event that has a confirmation: matched on the workshop form's
// title and date.
const EVENTS = [{ title: "AI365 Space Grand Opening", date: "2027-01-11" }];

const calendarUrl = (s: (typeof SESSIONS)[number]) =>
  `https://calendar.google.com/calendar/render?${new URLSearchParams({
    action: "TEMPLATE",
    text: "AI365 Space Grand Opening",
    dates: `20270111T${s.start}/20270111T${s.end}`,
    ctz: "Asia/Kuala_Lumpur",
    location: VENUE,
  })}`;

const DISPLAY = "'Barlow Condensed','Arial Narrow',Arial,sans-serif";
const BODY = "Inter,Arial,Helvetica,sans-serif";

export function eventEmailContent(
  formName: string,
  message: string | null | undefined,
): { subject: string; html: string } | null {
  const form = parseWorkshopForm(formName);
  if (
    !form ||
    !EVENTS.some((e) => e.date === form.date && form.title.includes(e.title))
  )
    return null;
  // The chosen session, only if the answers name one of the two exactly.
  const lines = (message ?? "").split("\n");
  const picked = SESSIONS.filter((s) =>
    lines.some((l) => l.trim().endsWith(`: ${s.label}`)),
  );
  const chosen = picked.length === 1 ? picked[0] : null;
  const row = (label: string, value: string) =>
    `<tr><td style="padding:0 0 14px 0;font-family:${BODY};font-size:16px;line-height:24px;color:#111111;"><span style="font-size:12px;font-weight:bold;color:#FF4A1C;">${label}</span><br><strong>${value}</strong></td></tr>`;
  const button = (s: (typeof SESSIONS)[number], label: string) =>
    `<tr><td style="padding:0 0 10px 0;"><a href="${calendarUrl(s).replace(/&/g, "&amp;")}" style="display:block;background-color:#111111;color:#ffffff;font-family:${BODY};font-size:15px;line-height:20px;font-weight:bold;text-align:center;text-decoration:none;padding:14px 16px;border-radius:6px;">${label}</a></td></tr>`;
  const html = `<!DOCTYPE html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head><body style="margin:0;padding:0;background-color:#FAF8F0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#FAF8F0"><tr><td align="center" style="padding:24px 12px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;">
<tr><td style="font-family:${DISPLAY};font-size:56px;line-height:52px;font-weight:900;font-style:italic;color:#111111;padding:0 0 16px 0;"><span style="color:#FF4A1C;">YOUR SEAT</span><br>IS RESERVED</td></tr>
<tr><td bgcolor="#FF4A1C" align="center" style="background-color:#FF4A1C;font-family:${DISPLAY};font-size:24px;line-height:28px;font-weight:900;font-style:italic;color:#111111;padding:11px 12px;">AI365 SPACE GRAND OPENING</td></tr>
<tr><td style="padding:22px 0 8px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
${row("DATE", "Monday, 11 January 2027")}
${row(chosen ? "YOUR SESSION" : "SESSIONS", chosen ? chosen.label : SESSIONS.map((s) => s.label).join("<br>"))}
${row("VENUE", VENUE)}
${row("ENTRY", "Free")}
${chosen ? button(chosen, "Add to Google Calendar") : SESSIONS.map((s) => button(s, `Add to Google Calendar: ${s.label}`)).join("")}
</table></td></tr>
<tr><td style="font-family:${BODY};font-size:15px;line-height:22px;color:#111111;padding:8px 0 0 0;"><strong>Live talk:</strong> What AI can do, what it can't, and where you fit in.<br>See you there!</td></tr>
</table></td></tr></table></body></html>`;
  return {
    subject:
      "Your seat is reserved: AI365 Space Grand Opening, 11 January 2027",
    html,
  };
}

// Best effort: with no key or sender set it does nothing, and a failure is the
// caller's to log, never to show.
export async function sendEventConfirmation(
  r: {
    to: string | null | undefined;
    formName: string | null | undefined;
    message: string | null | undefined;
    personId: string;
  },
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!apiKey || !from || !r.to || !r.formName) return;
  const content = eventEmailContent(r.formName, r.message);
  if (!content) return;
  const res = await fetchImpl("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      // A double submit inside Resend's window sends one copy.
      "Idempotency-Key": `event-confirm-${r.personId}-${parseWorkshopForm(r.formName)!.date}`,
    },
    body: JSON.stringify({ from, to: [r.to], ...content }),
    // The form request is waiting (crm-api.ts gives it 10 s in all).
    signal: AbortSignal.timeout(3000),
  });
  // Status only: Resend's error body can echo the address.
  if (!res.ok) throw new Error(`Resend answered ${res.status}`);
}
