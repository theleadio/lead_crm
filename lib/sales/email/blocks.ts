import { z } from "zod";

// The email editor's blocks, and how they become email HTML. Pure and free
// of Node-only imports, so the browser uses the same code for the live
// preview that the server uses to save and send.
//
// Every value is escaped here, links must be https (or mailto), and the
// server still runs the result through cleanBody (lib/email/campaign.ts), so
// the styles used below must stay inside that allowlist.

export const MAX_BLOCKS = 100;

const linkOrMail = z
  .string()
  .trim()
  .max(2000)
  .regex(
    /^(https:\/\/[^\s"'<>]+|mailto:[^\s"'<>]+)$/,
    "Links must start with https:// or mailto:",
  );
const align = z.enum(["left", "center"]);
const id = z.string().max(40);
// Optional text colour, from a short palette (hex, so the sender's cleaner keeps it).
export const TEXT_COLORS = {
  default: { hex: "", label: "Default" },
  muted: { hex: "#6e6e73", label: "Grey" },
  blue: { hex: "#2c5674", label: "Deep blue" },
  red: { hex: "#b42318", label: "Red" },
} as const;
export type TextColor = keyof typeof TEXT_COLORS;
const textColor = z.enum(["default", "muted", "blue", "red"]).optional();
export const SPACER_SIZES = [16, 32, 48] as const;

export const BUTTON_COLORS = {
  charcoal: { bg: "#3d3d3d", fg: "#ffffff", label: "Charcoal" },
  yellow: { bg: "#fbe33b", fg: "#0a0a0a", label: "LEAD yellow" },
  blue: { bg: "#2c5674", fg: "#ffffff", label: "Deep blue" },
} as const;
export type ButtonColor = keyof typeof BUTTON_COLORS;

export const blockSchema = z.discriminatedUnion("type", [
  z.object({
    id,
    type: z.literal("heading"),
    text: z.string().max(300),
    align,
    color: textColor,
  }),
  z.object({
    id,
    type: z.literal("text"),
    text: z.string().max(10000),
    align,
    color: textColor,
  }),
  z.object({
    id,
    type: z.literal("image"),
    url: z
      .string()
      .trim()
      .max(2000)
      .regex(
        /^https:\/\/[^\s"'<>]+$/,
        "Choose an image from the library, or paste an https:// address",
      ),
    alt: z.string().max(300),
    href: z.union([z.literal(""), linkOrMail]),
    // Optional display width in pixels (the logo is small). Unset = full width.
    width: z.number().int().min(16).max(1200).optional(),
  }),
  z.object({
    id,
    type: z.literal("button"),
    label: z.string().trim().min(1, "A button needs a label").max(80),
    href: linkOrMail,
    align,
    color: z.enum(["charcoal", "yellow", "blue"]),
  }),
  z.object({ id, type: z.literal("divider") }),
  z.object({
    id,
    type: z.literal("spacer"),
    size: z.union([z.literal(16), z.literal(32), z.literal(48)]),
  }),
]);
export const blocksSchema = z.array(blockSchema).max(MAX_BLOCKS);

export type Block = z.infer<typeof blockSchema>;

// What is wrong with a block, in words for the editor, or null.
export function blockProblem(b: Block): string | null {
  const p = blockSchema.safeParse(b);
  return p.success ? null : (p.error.issues[0]?.message ?? "Not complete.");
}
export type BlockType = Block["type"];

export const BLOCK_LABEL: Record<BlockType, string> = {
  heading: "Heading",
  text: "Text",
  image: "Image",
  button: "Button",
  divider: "Divider",
  spacer: "Space",
};

const newId = () => Math.random().toString(36).slice(2, 10);

// A fresh block of a type, with starting words that show what it is for.
export function newBlock(type: BlockType): Block {
  switch (type) {
    case "heading":
      return { id: newId(), type, text: "A clear headline", align: "left" };
    case "text":
      return {
        id: newId(),
        type,
        text: "Hi {{name}},\n\nWrite your message here.",
        align: "left",
      };
    case "image":
      return { id: newId(), type, url: "", alt: "", href: "" };
    case "button":
      return {
        id: newId(),
        type,
        label: "Register now",
        href: "https://thelead.io",
        align: "left",
        color: "charcoal",
      };
    case "divider":
      return { id: newId(), type };
    case "spacer":
      return { id: newId(), type, size: 32 };
  }
}

// What a new campaign starts with.
export const STARTER_BLOCKS = (): Block[] => [
  newBlock("heading"),
  newBlock("text"),
  newBlock("button"),
];

export const escapeHtml = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

// Text blocks take three marks: **bold**, *italic* and [words](https://link).
// A paragraph whose every line starts with "- " is a bullet list. Everything
// else is plain text. The text is escaped first, so a mark can't smuggle in
// HTML; a link that isn't https or mailto stays as plain text.
export function inlineMarkup(raw: string): string {
  let s = escapeHtml(raw);
  s = s.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
  // *italic*: a single star on each side, never touching a second star.
  s = s.replace(/(^|[^*])\*([^*\s][^*\n]*?)\*(?!\*)/g, "$1<em>$2</em>");
  s = s.replace(
    /\[([^\]\n]+)\]\(((?:https:\/\/|mailto:)[^\s()"<>]+)\)/g,
    '<a href="$2" style="color:#2c5674">$1</a>',
  );
  return s.replace(/\n/g, "<br />");
}

const alignStyle = (a: "left" | "center") =>
  a === "center" ? "text-align:center;" : "";
const colorStyle = (c: TextColor | undefined) =>
  c && TEXT_COLORS[c].hex ? `color:${TEXT_COLORS[c].hex};` : "";

// One block as email HTML.
export function renderBlock(b: Block): string {
  switch (b.type) {
    case "heading":
      return b.text.trim()
        ? `<h2 style="${alignStyle(b.align)}${colorStyle(b.color)}font-size:24px;line-height:1.3;margin:0 0 16px">${escapeHtml(b.text)}</h2>`
        : "";
    case "text":
      return b.text
        .split(/\n{2,}/)
        .map((p) => p.trim())
        .filter(Boolean)
        .map((p) => {
          const lines = p.split("\n").map((l) => l.trim());
          if (lines.every((l) => /^- +\S/.test(l))) {
            const items = lines
              .map(
                (l) =>
                  `<li style="margin:0 0 4px">${inlineMarkup(l.replace(/^- +/, ""))}</li>`,
              )
              .join("");
            return `<ul style="${alignStyle(b.align)}${colorStyle(b.color)}margin:0 0 16px;padding:0 0 0 20px">${items}</ul>`;
          }
          return `<p style="${alignStyle(b.align)}${colorStyle(b.color)}margin:0 0 16px">${inlineMarkup(p)}</p>`;
        })
        .join("");
    case "image": {
      if (!b.url) return "";
      const img = `<img src="${escapeHtml(b.url)}" alt="${escapeHtml(b.alt)}" ${b.width ? `width="${b.width}" ` : ""}style="display:block;max-width:100%;height:auto;border-radius:8px" />`;
      return `<div style="margin:0 0 16px">${b.href ? `<a href="${escapeHtml(b.href)}">${img}</a>` : img}</div>`;
    }
    case "button": {
      const c = BUTTON_COLORS[b.color];
      return (
        `<div style="${alignStyle(b.align)}margin:8px 0 24px">` +
        `<a href="${escapeHtml(b.href)}" style="display:inline-block;background-color:${c.bg};color:${c.fg};padding:12px 22px;border-radius:8px;font-weight:600;text-decoration:none">${escapeHtml(b.label)}</a>` +
        `</div>`
      );
    }
    case "spacer":
      return `<div style="padding:0 0 ${b.size}px"></div>`;
    case "divider":
      return `<hr style="border:none;border-top:1px solid #e5e5ea;margin:24px 0" />`;
  }
}

export function renderBlocks(blocks: Block[]): string {
  return blocks.map(renderBlock).join("\n");
}

// The unsubscribe footer, in the email's language.
export const FOOTER: Record<"en" | "zh", { why: string; link: string }> = {
  en: {
    why: "You are receiving this because you agreed to hear from LEAD.",
    link: "Unsubscribe",
  },
  zh: { why: "您收到此邮件是因为您同意接收 LEAD 的资讯。", link: "退订" },
};

// The frame every campaign is sent in, with the unsubscribe footer. Shared
// by the sender and the editor preview so the preview is what people get.
export function wrapEmail(
  bodyHtml: string,
  footer: { why: string; link: string; url: string },
  preheader = "",
): string {
  // The preheader is hidden text at the very top: inboxes show it after the
  // subject. Padding stops the start of the body bleeding in after it.
  const pre = preheader.trim()
    ? `<div style="display:none;max-height:0;overflow:hidden;font-size:1px;line-height:1px;color:#ffffff">${escapeHtml(preheader.trim())}${"&#847;&zwnj;&nbsp;".repeat(40)}</div>`
    : "";
  return (
    `<div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;font-size:16px;line-height:1.5;color:#1d1d1f">${pre}${bodyHtml}` +
    `<hr style="border:none;border-top:1px solid #e5e5e5;margin:32px 0 16px">` +
    `<p style="font-size:12px;color:#6e6e73">${footer.why} <a href="${escapeHtml(footer.url)}">${footer.link}</a></p></div>`
  );
}
