// Yellow and bold inside the HRDC message. The browser sends the words with
// four invisible characters around the marked ones, never HTML, so nothing
// else can get into the email.

const BOLD = "\uE000";
const BOLD_END = "\uE001";
const YELLOW = "\uE002";
const YELLOW_END = "\uE003";

export type Run = { text: string; yellow: boolean; bold: boolean };

// Spaces in a row are kept: HTML would show one.
const esc = (s: string) =>
  s
    .replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
    .replace(/ (?= )/g, "&#160;");

// Same runs, same string: neighbours alike are joined, and a mark never
// crosses a line break.
export function fromRuns(runs: Run[]): string {
  const joined: Run[] = [];
  for (const r of runs) {
    const last = joined.at(-1);
    if (last && last.yellow === r.yellow && last.bold === r.bold)
      last.text += r.text;
    else joined.push({ ...r });
  }
  return joined
    .map(({ text, yellow, bold }) =>
      plainText(text).replace(
        /[^\n]+/g,
        (s) =>
          `${bold ? BOLD : ""}${yellow ? YELLOW : ""}${s}${yellow ? YELLOW_END : ""}${bold ? BOLD_END : ""}`,
      ),
    )
    .join("");
}

export const plainText = (marked: string) =>
  marked.replace(/[\uE000-\uE003]/g, "");

// Escaped HTML. Marks end with their line, so a broken one can't leave a tag open.
export function marksToHtml(marked: string): string {
  return marked
    .split("\n")
    .map((line) => {
      let yellow = false;
      let bold = false;
      let html = "";
      for (const part of line.split(/([\uE000-\uE003])/)) {
        if (part === BOLD || part === BOLD_END) bold = part === BOLD;
        else if (part === YELLOW || part === YELLOW_END)
          yellow = part === YELLOW;
        else if (part) {
          const tag = bold ? "strong" : "span";
          html +=
            bold || yellow
              ? `<${tag}${yellow ? ' style="background:#ff0;color:#000"' : ""}>${esc(part)}</${tag}>`
              : esc(part);
        }
      }
      return html;
    })
    .join("<br>");
}
