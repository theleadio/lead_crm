import type { Block } from "./blocks.ts";

// Ready-made starting points for a new campaign, each with the LEAD logo at
// the top. Pure data, so the New campaign form and the tests share it. The
// logo is the round LEAD mark served by the CRM itself (public/brand).
export const LOGO_URL = "https://crm.thelead.io/brand/lead-mark.png";

export type EmailTemplate = {
  id: string;
  label: string;
  note: string;
  name: string;
  subject: string;
  blocks: () => Block[];
};

const id = () => Math.random().toString(36).slice(2, 10);
const logo = (): Block => ({
  id: id(),
  type: "image",
  url: LOGO_URL,
  alt: "LEAD",
  href: "https://thelead.io",
  width: 56,
});
const heading = (text: string): Block => ({
  id: id(),
  type: "heading",
  text,
  align: "left",
});
const text = (t: string): Block => ({
  id: id(),
  type: "text",
  text: t,
  align: "left",
});
const button = (
  label: string,
  href: string,
  color: "charcoal" | "yellow" | "blue" = "yellow",
): Block => ({ id: id(), type: "button", label, href, align: "left", color });
const divider = (): Block => ({ id: id(), type: "divider" });

export const EMAIL_TEMPLATES: EmailTemplate[] = [
  {
    id: "class-announcement",
    label: "Class announcement",
    note: "Open seats for a new class: date, place, price and one button.",
    name: "Class announcement",
    subject: "New class: [course name], [date]",
    blocks: () => [
      logo(),
      heading("[Course name]: seats now open"),
      text(
        "Hi {{name}},\n\nWe are opening seats for **[Course name]**.\n\n**When:** [date and time]\n**Where:** [venue, city]\n**Fee:** [price] (SST included)\n\n[One or two lines on what people will build or learn.]",
      ),
      button(
        "Reserve my seat",
        "https://thelead.io/programmes-events/",
        "yellow",
      ),
      divider(),
      text(
        "Questions? Reply to this email or WhatsApp us and we will help you choose the right class.",
      ),
    ],
  },
  {
    id: "last-seats",
    label: "Last seats reminder",
    note: "A short nudge a few days before a class that still has seats.",
    name: "Last seats reminder",
    subject: "Last seats: [course name] on [date]",
    blocks: () => [
      logo(),
      heading("Only a few seats left"),
      text(
        "Hi {{name}},\n\n**[Course name]** starts on **[date]** and there are only a few seats left.\n\nIf you want to join, please book this week so we can keep your seat.",
      ),
      button(
        "Book my seat",
        "https://thelead.io/programmes-events/",
        "charcoal",
      ),
    ],
  },
  {
    id: "newsletter",
    label: "Monthly newsletter",
    note: "A news update with two short stories and one button.",
    name: "Monthly newsletter",
    subject: "LEAD news: [month]",
    blocks: () => [
      logo(),
      heading("What is new at LEAD"),
      text("Hi {{name}},\n\nHere is what happened this month."),
      divider(),
      heading("[First story]"),
      text("[Two or three lines.]"),
      heading("[Second story]"),
      text("[Two or three lines.]"),
      button(
        "See upcoming classes",
        "https://thelead.io/programmes-events/",
        "blue",
      ),
    ],
  },
  {
    id: "thank-you",
    label: "Thank you after class",
    note: "Sent after a class: thanks, materials and the next step.",
    name: "Thank you after class",
    subject: "Thank you for joining [course name]",
    blocks: () => [
      logo(),
      heading("Thank you for joining us"),
      text(
        "Hi {{name}},\n\nThank you for joining **[course name]**. We hope you enjoyed it.\n\nYour materials and recordings are in the LEAD learning portal. If you have a question about anything we covered, just reply to this email.",
      ),
      button("Open the learning portal", "https://class.thelead.io/", "yellow"),
      divider(),
      text(
        "Want to go further? See our next classes and pick the one that fits your goals.",
      ),
      button(
        "See next classes",
        "https://thelead.io/programmes-events/",
        "charcoal",
      ),
    ],
  },
];

export const templateById = (id: string | null | undefined) =>
  EMAIL_TEMPLATES.find((t) => t.id === id) ?? null;
