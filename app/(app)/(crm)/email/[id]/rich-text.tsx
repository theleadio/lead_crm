"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { escapeHtml, inlineMarkup } from "@/lib/sales/email/blocks";

// Editing a text block right on the email. The saved value stays the same
// small markup the renderer has always understood (**bold**, *italic*,
// [words](https://link), "- " lists, {{name}}), so saving, sending and old
// campaigns are unchanged: this file only turns that markup into editable
// HTML and back.

const NAME_CHIP =
  '<span data-var="name" contenteditable="false" class="email-var">name</span>';

const withChips = (html: string) =>
  html.replace(/\{\{\s*name\s*\}\}/g, NAME_CHIP);

// Markup -> the HTML shown while editing. Mirrors renderBlock's text case.
export function toEditable(text: string): string {
  const paras = text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (paras.length === 0) return "<p><br></p>";
  return paras
    .map((p) => {
      const lines = p.split("\n").map((l) => l.trim());
      if (lines.every((l) => /^- +\S/.test(l))) {
        return `<ul>${lines
          .map(
            (l) => `<li>${withChips(inlineMarkup(l.replace(/^- +/, "")))}</li>`,
          )
          .join("")}</ul>`;
      }
      return `<p>${withChips(inlineMarkup(p))}</p>`;
    })
    .join("");
}

// Wraps inner text in a mark, keeping spaces outside it so "*a *" can't
// happen (the renderer would not see it as italic).
function mark(inner: string, m: string): string {
  if (!inner.trim() || inner.includes("\n")) return inner;
  const lead = inner.match(/^\s*/)?.[0] ?? "";
  const tail = inner.match(/\s*$/)?.[0] ?? "";
  return `${lead}${m}${inner.trim()}${m}${tail}`;
}

function inline(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return (node.textContent ?? "").replace(/ /g, " ");
  }
  if (!(node instanceof HTMLElement)) return "";
  if (node.dataset.var === "name") return "{{name}}";
  const tag = node.tagName;
  if (tag === "BR") return "\n";
  const inner = Array.from(node.childNodes).map(inline).join("");
  const weight = node.style.fontWeight;
  if (
    tag === "STRONG" ||
    tag === "B" ||
    weight === "bold" ||
    Number(weight) >= 600
  )
    return mark(inner, "**");
  if (tag === "EM" || tag === "I" || node.style.fontStyle === "italic")
    return mark(inner, "*");
  if (tag === "A") {
    const href = node.getAttribute("href") ?? "";
    return /^(https:\/\/|mailto:)/.test(href) && inner.trim()
      ? `[${inner.trim()}](${href})`
      : inner;
  }
  if (tag === "DIV" || tag === "P") return `\n${inner}`;
  return inner;
}

// The editable HTML -> markup.
export function fromEditable(root: HTMLElement): string {
  const out: string[] = [];
  let loose = "";
  const flush = () => {
    if (loose.trim()) out.push(loose.trim());
    loose = "";
  };
  for (const n of Array.from(root.childNodes)) {
    const el = n instanceof HTMLElement ? n : null;
    if (el && (el.tagName === "UL" || el.tagName === "OL")) {
      flush();
      const items = Array.from(el.querySelectorAll(":scope > li"))
        .map((li) => inline(li).replace(/\n+/g, " ").trim())
        .filter(Boolean)
        .map((t) => `- ${t}`);
      if (items.length) out.push(items.join("\n"));
    } else if (el && /^(P|DIV|H\d|BLOCKQUOTE)$/.test(el.tagName)) {
      flush();
      const t = Array.from(el.childNodes)
        .map(inline)
        .join("")
        .replace(/^\n+|\n+$/g, "");
      if (t.trim()) out.push(t);
    } else {
      loose += inline(n);
    }
  }
  flush();
  return out.join("\n\n").replace(/\n{3,}/g, "\n\n");
}

// Keeps a contentEditable in step with a value without fighting the caret:
// the DOM is only rewritten when the value changed from outside (undo, a
// new block), never while the person types.
function useSynced(
  ref: React.RefObject<HTMLElement | null>,
  value: string,
  render: (v: string) => string,
) {
  const last = useRef<string | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || last.current === value) return;
    el.innerHTML = render(value);
    last.current = value;
  }, [ref, value, render]);
  return last;
}

const pastePlain = (e: React.ClipboardEvent) => {
  e.preventDefault();
  const text = e.clipboardData.getData("text/plain");
  document.execCommand("insertText", false, text);
};

export function RichText({
  value,
  onChange,
  onFocus,
  style,
  className,
  editorRef,
}: {
  value: string;
  onChange: (v: string) => void;
  onFocus?: () => void;
  style?: React.CSSProperties;
  className?: string;
  editorRef?: React.RefObject<HTMLDivElement | null>;
}) {
  const own = useRef<HTMLDivElement>(null);
  const ref = editorRef ?? own;
  const lastRef = useSynced(ref, value, toEditable);
  return (
    <div
      ref={ref}
      role="textbox"
      aria-multiline="true"
      aria-label="Text"
      contentEditable
      suppressContentEditableWarning
      spellCheck
      className={className}
      style={style}
      onFocus={() => {
        document.execCommand("defaultParagraphSeparator", false, "p");
        document.execCommand("styleWithCSS", false, "false");
        onFocus?.();
      }}
      onPaste={pastePlain}
      onInput={(e) => {
        const v = fromEditable(e.currentTarget);
        lastRef.current = v;
        onChange(v);
      }}
    />
  );
}

// A one-line editable (headings, button words). Enter does nothing.
export function PlainText({
  value,
  onChange,
  onFocus,
  label,
  placeholder,
  style,
  className,
}: {
  value: string;
  onChange: (v: string) => void;
  onFocus?: () => void;
  label: string;
  placeholder?: string;
  style?: React.CSSProperties;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const lastRef = useSynced(ref, value, escapeHtml);
  useEffect(() => {
    ref.current?.toggleAttribute("data-empty", !value);
  }, [value]);
  return (
    <span
      ref={ref}
      role="textbox"
      aria-label={label}
      data-placeholder={placeholder}
      contentEditable
      suppressContentEditableWarning
      className={className}
      style={style}
      onFocus={onFocus}
      onPaste={pastePlain}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.preventDefault();
      }}
      onInput={(e) => {
        const v = (e.currentTarget.textContent ?? "").replace(/ /g, " ");
        lastRef.current = v;
        onChange(v);
      }}
    />
  );
}

// Formatting the current selection inside a RichText.
export const format = {
  bold: () => document.execCommand("bold"),
  italic: () => document.execCommand("italic"),
  list: () => document.execCommand("insertUnorderedList"),
  link: (url: string) => document.execCommand("createLink", false, url),
  unlink: () => document.execCommand("unlink"),
  // Placed by hand: execCommand("insertHTML") lifts an uneditable span out
  // of its paragraph in Chrome.
  name: () => {
    const sel = window.getSelection();
    if (!sel?.rangeCount) return;
    const r = sel.getRangeAt(0);
    r.deleteContents();
    const tpl = document.createElement("template");
    tpl.innerHTML = NAME_CHIP;
    const chip = tpl.content.firstChild as Node;
    const after = document.createTextNode("\u00a0");
    r.insertNode(after);
    r.insertNode(chip);
    r.setStartAfter(after);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
  },
};
