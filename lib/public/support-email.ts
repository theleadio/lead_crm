// The confirmation a student gets after the support form: the ticket number
// and when to expect a reply. Plain wording kept here (not a Resend hosted
// template) so it works before anyone builds one; send through Resend with
// RESEND_API_KEY and EMAIL_FROM, the same variables the automations use. With
// either missing it does nothing, and the caller never fails because of it.

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export type TicketReceipt = {
  to: string;
  name: string;
  number: string;
  language: "en" | "zh";
};

export function receiptContent(r: Omit<TicketReceipt, "to">) {
  const name = esc(r.name);
  const number = esc(r.number);
  if (r.language === "zh")
    return {
      subject: `我们已收到您的申请 ${r.number}`,
      html: `<p>${name}，您好：</p><p>我们已收到您的申请，编号为 <strong>${number}</strong>。我们会在下一个工作日（周一至周五，上午 8:30 至下午 4:30，马来西亚时间）回复您。</p><p>如需补充资料，请直接回复此邮件并注明编号。</p><p>LEAD</p>`,
    };
  return {
    subject: `We've received your request ${r.number}`,
    html: `<p>Hi ${name},</p><p>We've received your request. Your ticket number is <strong>${number}</strong>. We reply by the next working day (Monday to Friday, 8:30 AM to 4:30 PM, Malaysia time).</p><p>If you need to add anything, reply to this email and keep the ticket number in it.</p><p>LEAD</p>`,
  };
}

export async function sendTicketReceipt(
  r: TicketReceipt,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!apiKey || !from) return;
  const { subject, html } = receiptContent(r);
  const res = await fetchImpl("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      // A retry inside Resend's window can't send a second copy.
      "Idempotency-Key": `ticket-received-${r.number}`,
    },
    body: JSON.stringify({ from, to: [r.to], subject, html }),
  });
  // Status only: Resend's error body can echo the address.
  if (!res.ok) throw new Error(`Resend answered ${res.status}`);
}
