"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlignLeft,
  Bold,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  CircleCheck,
  Code,
  Copy,
  Eye,
  GripVertical,
  Image as ImageIcon,
  ImagePlus,
  Italic,
  Layers,
  LayoutTemplate,
  Link as LinkIcon,
  List,
  Minus,
  Monitor,
  MoveVertical,
  PenLine,
  Plus,
  RectangleHorizontal,
  Redo2,
  Send,
  Smartphone,
  Trash2,
  Type,
  Undo2,
  User,
  X,
} from "lucide-react";
import {
  BLOCK_LABEL,
  blockProblem,
  BUTTON_COLORS,
  type ButtonColor,
  FOOTER,
  MAX_BLOCKS,
  newBlock,
  renderBlock,
  renderBlocks,
  SPACER_SIZES,
  STARTER_BLOCKS,
  TEXT_COLORS,
  type TextColor,
  wrapEmail,
  type Block,
  type BlockType,
} from "@/lib/sales/email/blocks";
import { LOGO_URL } from "@/lib/sales/email/templates";
import { UploadButton, type PickerImage } from "../../social/media-picker";
import { button, ghostButton, field } from "../../ui";
import { format, PlainText, RichText } from "./rich-text";

// The email editor: a canvas that shows the email as it will look, where
// words are edited in place, with blocks to add on the left and the chosen
// block's settings on the right. It renders the same named fields the page's
// form has always submitted (name, subject, preheader, mode, blocks or
// bodyHtml), and the server renders the blocks again itself.

const SAMPLE_NAME = "Aisyah";
type Kind = BlockType | "logo";

const PALETTE: { kind: Kind; label: string; icon: React.ReactNode }[] = [
  {
    kind: "logo",
    label: "LEAD logo",
    icon: (
      // eslint-disable-next-line @next/next/no-img-element -- the LEAD mark
      <img
        src="/brand/lead-mark.png"
        alt=""
        className="size-5 rounded-full bg-[#2b2d35] p-0.5"
      />
    ),
  },
  { kind: "heading", label: "Heading", icon: <Type /> },
  { kind: "text", label: "Text", icon: <AlignLeft /> },
  { kind: "image", label: "Image", icon: <ImageIcon /> },
  { kind: "button", label: "Button", icon: <RectangleHorizontal /> },
  { kind: "divider", label: "Divider", icon: <Minus /> },
  { kind: "spacer", label: "Space", icon: <MoveVertical /> },
];
const ICON: Record<BlockType, React.ReactNode> = {
  heading: <Type />,
  text: <AlignLeft />,
  image: <ImageIcon />,
  button: <RectangleHorizontal />,
  divider: <Minus />,
  spacer: <MoveVertical />,
};

function make(kind: Kind): Block {
  if (kind === "logo")
    return {
      ...newBlock("image"),
      url: LOGO_URL,
      alt: "LEAD",
      href: "https://thelead.io",
      width: 56,
    } as Block;
  return newBlock(kind);
}

// A short line for the layers list.
function summary(b: Block): string {
  const plain = (s: string) =>
    s
      .replace(/\{\{\s*name\s*\}\}/g, "name")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/[*#]/g, "")
      .replace(/\s+/g, " ")
      .trim();
  switch (b.type) {
    case "heading":
    case "text":
      return plain(b.text) || "(empty)";
    case "image":
      return b.url === LOGO_URL
        ? "LEAD logo"
        : b.alt || (b.url ? "Image" : "No image yet");
    case "button":
      return b.label || "Button";
    case "divider":
      return "Divider";
    case "spacer":
      return `Space, ${b.size === 16 ? "small" : b.size === 32 ? "medium" : "large"}`;
  }
}

function previewDoc(body: string, preheader: string): string {
  const html = wrapEmail(
    body.replace(/\{\{\s*name\s*\}\}/g, SAMPLE_NAME),
    { ...FOOTER.en, url: "#" },
    preheader.replace(/\{\{\s*name\s*\}\}/g, SAMPLE_NAME),
  );
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head><body style="margin:0;padding:32px;background:#ffffff">${html}</body></html>`;
}

// The canvas copies the sent email's look (wrapEmail + renderBlock).
const PAPER_CSS = `
.email-paper{font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;font-size:16px;line-height:1.5;color:#1d1d1f}
.email-paper h2{font-size:24px;line-height:1.3;margin:0 0 16px;font-weight:700}
.email-paper p{margin:0 0 16px}
.email-paper ul{margin:0 0 16px;padding:0 0 0 20px;list-style:disc}
.email-paper li{margin:0 0 4px}
.email-paper a{color:#2c5674;text-decoration:underline}
.email-paper strong,.email-paper b{font-weight:700}
.email-paper [contenteditable]{outline:none;cursor:text}
.email-paper [data-empty]:before{content:attr(data-placeholder);color:#a1a1aa}
.email-var{display:inline-block;background:#fdf3d6;color:#8a5d00;border-radius:5px;padding:0 6px;font-size:.85em;font-weight:600;line-height:1.5;user-select:all}
`;

// Undo/redo over the blocks. Typing in one block within a second counts
// as one step.
type Hist = {
  past: Block[][];
  now: Block[];
  future: Block[][];
  key: string | null;
  at: number;
};
function useHistory(initial: Block[]) {
  const [h, setH] = useState<Hist>({
    past: [],
    now: initial,
    future: [],
    key: null,
    at: 0,
  });
  const set = useCallback(
    (fn: (b: Block[]) => Block[], key?: string) =>
      setH((s) => {
        const next = fn(s.now);
        if (next === s.now) return s;
        const at = Date.now();
        const same = !!key && s.key === key && at - s.at < 1000;
        return {
          past: same ? s.past : [...s.past.slice(-99), s.now],
          now: next,
          future: [],
          key: key ?? null,
          at,
        };
      }),
    [],
  );
  const undo = () =>
    setH((s) =>
      s.past.length
        ? {
            past: s.past.slice(0, -1),
            now: s.past[s.past.length - 1],
            future: [s.now, ...s.future],
            key: null,
            at: 0,
          }
        : s,
    );
  const redo = () =>
    setH((s) =>
      s.future.length
        ? {
            past: [...s.past, s.now],
            now: s.future[0],
            future: s.future.slice(1),
            key: null,
            at: 0,
          }
        : s,
    );
  return {
    blocks: h.now,
    set,
    undo,
    redo,
    canUndo: h.past.length > 0,
    canRedo: h.future.length > 0,
  };
}

// Closes a popover on a click outside it.
function useDismiss(
  ref: React.RefObject<HTMLElement | null>,
  open: boolean,
  close: () => void,
) {
  useEffect(() => {
    if (!open) return;
    const on = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close();
    };
    document.addEventListener("mousedown", on);
    return () => document.removeEventListener("mousedown", on);
  }, [ref, open, close]);
}

type Drag = { kind: "move"; from: number } | { kind: "new"; what: Kind } | null;

export function EmailEditor({
  initialBlocks,
  initialHtml,
  library,
  nameInit,
  subjectInit,
  preheaderInit,
  canSaveTemplate,
}: {
  initialBlocks: Block[] | null;
  initialHtml: string;
  library: PickerImage[];
  nameInit: string;
  subjectInit: string;
  preheaderInit: string;
  canSaveTemplate: boolean;
}) {
  const [mode, setMode] = useState<"blocks" | "html">(
    initialBlocks ? "blocks" : initialHtml.trim() ? "html" : "blocks",
  );
  const h = useHistory(
    initialBlocks ?? (initialHtml.trim() ? [] : STARTER_BLOCKS()),
  );
  const { blocks } = h;
  const [html, setHtml] = useState(initialHtml);
  const [width, setWidth] = useState<"desktop" | "phone">("desktop");
  const [view, setView] = useState<"edit" | "preview">("edit");
  const [images, setImages] = useState(library);
  const [selected, setSelected] = useState<string | null>(null);
  const [drag, setDrag] = useState<Drag>(null);
  const [over, setOver] = useState<number | null>(null);
  const [subject, setSubject] = useState(subjectInit);
  const [preheader, setPreheader] = useState(preheaderInit);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [confirmBlocks, setConfirmBlocks] = useState(false);
  const textRefs = useRef(new Map<string, HTMLDivElement | null>());
  const templateRef = useRef<HTMLDivElement>(null);
  const closeTemplate = useCallback(() => setTemplateOpen(false), []);
  useDismiss(templateRef, templateOpen, closeTemplate);

  const body = mode === "blocks" ? renderBlocks(blocks) : html;
  const problems = useMemo(
    () =>
      mode === "blocks"
        ? blocks
            .map((b, i) => ({ b, i, p: blockProblem(b) }))
            .filter((x): x is { b: Block; i: number; p: string } => !!x.p)
        : [],
    [blocks, mode],
  );
  // An unfinished block stops the form from submitting (and losing the
  // other edits to a server refusal): the browser shows this message.
  const problem = problems[0]
    ? `${BLOCK_LABEL[problems[0].b.type]} ${problems[0].i + 1}: ${problems[0].p}`
    : "";
  const guard = useRef<HTMLInputElement>(null);
  useEffect(() => {
    guard.current?.setCustomValidity(problem);
  }, [problem]);
  const doc = useMemo(() => previewDoc(body, preheader), [body, preheader]);

  const index = blocks.findIndex((b) => b.id === selected);
  const current = index >= 0 ? blocks[index] : null;

  const update = (id: string, patch: Partial<Block>, key?: string) =>
    h.set(
      (bs) => bs.map((b) => (b.id === id ? ({ ...b, ...patch } as Block) : b)),
      key,
    );
  const moveTo = (from: number, to: number) =>
    h.set((bs) => {
      if (from === to || to < 0 || to >= bs.length) return bs;
      const next = [...bs];
      const [m] = next.splice(from, 1);
      next.splice(to, 0, m);
      return next;
    });
  // Drop zone `at` sits before block `at`; moving down counts the gap left.
  const dropAt = (at: number) => {
    if (!drag) return;
    if (drag.kind === "move") {
      const to = at > drag.from ? at - 1 : at;
      moveTo(drag.from, to);
    } else insert(drag.what, at);
    setDrag(null);
    setOver(null);
  };
  const insert = (kind: Kind, at?: number) => {
    if (blocks.length >= MAX_BLOCKS) return;
    const b = make(kind);
    const pos = at ?? (index >= 0 ? index + 1 : blocks.length);
    h.set((bs) => [...bs.slice(0, pos), b, ...bs.slice(pos)]);
    setSelected(b.id);
    requestAnimationFrame(() =>
      document
        .getElementById(`blk-${b.id}`)
        ?.scrollIntoView({ block: "nearest", behavior: "smooth" }),
    );
  };
  const duplicate = (i: number) => {
    const b = { ...blocks[i], id: Math.random().toString(36).slice(2, 10) };
    h.set((bs) => [...bs.slice(0, i + 1), b, ...bs.slice(i + 1)]);
    setSelected(b.id);
  };
  const remove = (id: string) => {
    h.set((bs) => bs.filter((b) => b.id !== id));
    setSelected(null);
  };

  // Keyboard: Escape leaves the block; Delete removes it, and ctrl/cmd+Z
  // undoes, when not typing in a box.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      const typing =
        t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName);
      if (e.key === "Escape") {
        setSelected(null);
        setTemplateOpen(false);
        (document.activeElement as HTMLElement | null)?.blur?.();
      } else if (
        !typing &&
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === "z"
      ) {
        e.preventDefault();
        if (e.shiftKey) h.redo();
        else h.undo();
      } else if (
        !typing &&
        (e.key === "Delete" || e.key === "Backspace") &&
        selected
      ) {
        e.preventDefault();
        remove(selected);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const paperWidth = width === "phone" ? 375 : 600;
  const seg = (on: boolean) =>
    `inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-xs font-medium ${on ? "bg-surface-sunken text-ink shadow-sm" : "text-ink-muted hover:text-ink"}`;
  const iconBtn =
    "text-ink-muted hover:bg-surface-muted hover:text-ink inline-flex size-8 cursor-pointer items-center justify-center rounded-lg disabled:cursor-default disabled:opacity-30 [&_svg]:size-4";

  return (
    <div className="border-line bg-surface-raised flex flex-col overflow-hidden rounded-2xl border lg:h-[calc(100dvh-10.5rem)] lg:min-h-[640px]">
      <style>{PAPER_CSS}</style>
      <input type="hidden" name="mode" value={mode} />
      <input
        ref={guard}
        aria-hidden="true"
        tabIndex={-1}
        className="sr-only"
        defaultValue=""
      />
      {mode === "blocks" ? (
        <input type="hidden" name="blocks" value={JSON.stringify(blocks)} />
      ) : (
        <input type="hidden" name="bodyHtml" value={html} />
      )}

      {/* Toolbar */}
      <div className="border-line flex flex-wrap items-center gap-2 border-b px-3 py-2">
        <PenLine className="text-ink-subtle size-4 shrink-0" aria-hidden />
        <input
          name="name"
          defaultValue={nameInit}
          required
          maxLength={120}
          aria-label="Campaign name (only staff see this)"
          title="Campaign name (only staff see this)"
          className="hover:bg-surface-muted focus:bg-surface-muted min-w-48 flex-1 truncate rounded-md bg-transparent px-1.5 py-1 text-[15px] font-semibold outline-none"
        />
        {mode === "blocks" && (
          <>
            <button
              type="button"
              className={iconBtn}
              onClick={h.undo}
              disabled={!h.canUndo}
              aria-label="Undo"
              title="Undo"
            >
              <Undo2 />
            </button>
            <button
              type="button"
              className={iconBtn}
              onClick={h.redo}
              disabled={!h.canRedo}
              aria-label="Redo"
              title="Redo"
            >
              <Redo2 />
            </button>
            <div
              role="group"
              aria-label="Edit or preview"
              className="bg-surface-muted flex gap-0.5 rounded-lg p-0.5"
            >
              <button
                type="button"
                aria-pressed={view === "edit"}
                onClick={() => setView("edit")}
                className={seg(view === "edit")}
              >
                <PenLine className="size-3.5" /> Edit
              </button>
              <button
                type="button"
                aria-pressed={view === "preview"}
                onClick={() => {
                  setView("preview");
                  setSelected(null);
                }}
                className={seg(view === "preview")}
              >
                <Eye className="size-3.5" /> Preview
              </button>
            </div>
          </>
        )}
        <div
          role="group"
          aria-label="Preview width"
          className="bg-surface-muted flex gap-0.5 rounded-lg p-0.5"
        >
          <button
            type="button"
            aria-pressed={width === "desktop"}
            onClick={() => setWidth("desktop")}
            className={seg(width === "desktop")}
          >
            <Monitor className="size-3.5" /> Desktop
          </button>
          <button
            type="button"
            aria-pressed={width === "phone"}
            onClick={() => setWidth("phone")}
            className={seg(width === "phone")}
          >
            <Smartphone className="size-3.5" /> Phone
          </button>
        </div>
        <span className="bg-line mx-1 hidden h-6 w-px sm:block" />
        {canSaveTemplate && mode === "blocks" && (
          <div ref={templateRef} className="relative">
            <button
              type="button"
              className={`${ghostButton} !h-8 !px-3`}
              aria-expanded={templateOpen}
              onClick={() => setTemplateOpen((o) => !o)}
            >
              <LayoutTemplate className="size-4" /> Save as template
            </button>
            {templateOpen && (
              <div className="border-line-strong bg-surface-muted absolute right-0 z-30 mt-2 w-72 rounded-xl border p-3 shadow-2xl">
                <label className="text-sm font-medium" htmlFor="tpl-name">
                  Template name
                </label>
                <input
                  id="tpl-name"
                  name="templateName"
                  maxLength={80}
                  autoFocus
                  placeholder="e.g. Class announcement"
                  className={`${field} mt-1 w-full`}
                />
                <p className="text-ink-muted mt-1.5 text-xs">
                  Saves this email, then adds it to your templates for new
                  campaigns.
                </p>
                <button
                  type="submit"
                  name="then"
                  value="template"
                  className={`${button} mt-2 !h-8 w-full justify-center`}
                >
                  Save template
                </button>
              </div>
            )}
          </div>
        )}
        <button
          type="submit"
          name="then"
          value="test"
          className={`${ghostButton} !h-8 !px-3`}
          title="Saves, then emails you a test"
        >
          <Send className="size-4" /> Send me a test
        </button>
        <button type="submit" className={`${button} !h-8`}>
          Save
        </button>
      </div>

      <div className="grid min-h-0 flex-1 lg:grid-cols-[232px_minmax(0,1fr)_300px]">
        {/* Left: add blocks + layers */}
        <aside className="border-line hidden min-h-0 flex-col gap-5 overflow-y-auto border-r p-4 lg:flex">
          {mode === "blocks" ? (
            <>
              <div>
                <h3 className="text-ink-subtle text-[11px] font-semibold tracking-wider uppercase">
                  Add a block
                </h3>
                <p className="text-ink-subtle mt-0.5 text-xs">
                  Click to add below the selected block, or drag onto the email.
                </p>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  {PALETTE.map((p) => (
                    <button
                      key={p.kind}
                      type="button"
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.effectAllowed = "copy";
                        e.dataTransfer.setData("text/plain", p.kind);
                        setDrag({ kind: "new", what: p.kind });
                      }}
                      onDragEnd={() => {
                        setDrag(null);
                        setOver(null);
                      }}
                      onClick={() => insert(p.kind)}
                      className={`flex h-16 cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border text-xs transition-colors [&_svg]:size-[18px] ${p.kind === "logo" ? "border-lead-yellow/40 bg-yellow-soft/40 text-ink hover:bg-yellow-soft/70 [&>span:first-child]:text-lead-yellow" : "border-line bg-surface-muted text-ink-muted hover:border-line-strong hover:text-ink [&>span:first-child]:text-ink"}`}
                    >
                      <span className="flex h-5 items-center text-base">
                        {p.icon}
                      </span>
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <h3 className="text-ink-subtle flex items-center gap-1.5 text-[11px] font-semibold tracking-wider uppercase">
                  <Layers className="size-3.5" /> Layers
                </h3>
                {blocks.length === 0 ? (
                  <p className="text-ink-subtle mt-2 text-xs">No blocks yet.</p>
                ) : (
                  <ol className="mt-2 space-y-0.5">
                    {blocks.map((b, i) => (
                      <li
                        key={b.id}
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.effectAllowed = "move";
                          e.dataTransfer.setData("text/plain", b.id);
                          setDrag({ kind: "move", from: i });
                        }}
                        onDragEnd={() => {
                          setDrag(null);
                          setOver(null);
                        }}
                        onDragOver={(e) => {
                          if (!drag) return;
                          e.preventDefault();
                          const r = e.currentTarget.getBoundingClientRect();
                          setOver(e.clientY < r.top + r.height / 2 ? i : i + 1);
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          if (over !== null) dropAt(over);
                        }}
                        className={`relative ${drag?.kind === "move" && drag.from === i ? "opacity-40" : ""}`}
                      >
                        {over === i && (
                          <span className="bg-lead-blue absolute inset-x-0 -top-px h-0.5 rounded" />
                        )}
                        {over === i + 1 && i === blocks.length - 1 && (
                          <span className="bg-lead-blue absolute inset-x-0 -bottom-px h-0.5 rounded" />
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setSelected(b.id);
                            setView("edit");
                            document
                              .getElementById(`blk-${b.id}`)
                              ?.scrollIntoView({
                                block: "nearest",
                                behavior: "smooth",
                              });
                          }}
                          className={`flex h-8 w-full cursor-pointer items-center gap-2 rounded-lg px-2 text-left text-[13px] [&_svg]:size-3.5 ${selected === b.id ? "bg-surface-sunken text-ink" : "text-ink-muted hover:bg-surface-muted hover:text-ink"}`}
                        >
                          <span className="shrink-0">{ICON[b.type]}</span>
                          <span className="min-w-0 flex-1 truncate">
                            {summary(b)}
                          </span>
                          {blockProblem(b) && (
                            <CircleAlert className="text-danger shrink-0" />
                          )}
                          <GripVertical className="text-ink-subtle shrink-0 cursor-grab" />
                        </button>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </>
          ) : (
            <div className="text-sm">
              <h3 className="font-medium">HTML mode</h3>
              <p className="text-ink-muted mt-1 text-xs">
                This email is written in HTML. Use {"{{name}}"} for the
                person&apos;s name. An unsubscribe link is always added at the
                bottom.
              </p>
            </div>
          )}
        </aside>

        {/* Centre: the canvas */}
        <main
          className="relative min-h-[560px] overflow-y-auto bg-[#0a0b0e] bg-[radial-gradient(#ffffff0d_1px,transparent_1px)] [background-size:18px_18px] px-4 py-6"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelected(null);
          }}
        >
          <div
            className="mx-auto transition-[max-width] duration-200"
            style={{ maxWidth: paperWidth }}
          >
            {/* The inbox line, edited in place */}
            <div className="border-line-strong bg-surface-raised flex gap-3 rounded-t-xl border border-b-0 px-4 py-3">
              <span
                aria-hidden
                className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-[#2b2d35]"
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- the LEAD mark */}
                <img src="/brand/lead-mark.png" alt="" className="size-6" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2 text-[13px]">
                  <b>LEAD</b>
                  <span className="text-ink-subtle text-xs">
                    to {SAMPLE_NAME}
                  </span>
                  <span className="text-ink-subtle ml-auto text-[11px] tracking-wide uppercase">
                    Inbox line
                  </span>
                </div>
                <input
                  name="subject"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  required
                  maxLength={200}
                  placeholder="Subject"
                  aria-label="Subject"
                  className="placeholder:text-ink-subtle hover:bg-surface-muted focus:bg-surface-muted -mx-1.5 mt-0.5 block w-[calc(100%+0.75rem)] rounded-md bg-transparent px-1.5 py-0.5 text-[14px] font-semibold outline-none"
                />
                <input
                  name="preheader"
                  value={preheader}
                  onChange={(e) => setPreheader(e.target.value)}
                  maxLength={150}
                  placeholder="Preview text: the grey line inboxes show after the subject"
                  aria-label="Preview text (optional)"
                  className="text-ink-muted placeholder:text-ink-subtle hover:bg-surface-muted focus:bg-surface-muted -mx-1.5 block w-[calc(100%+0.75rem)] rounded-md bg-transparent px-1.5 py-0.5 text-[13px] outline-none"
                />
              </div>
            </div>

            {mode === "html" ? (
              <div className="grid gap-0">
                <textarea
                  aria-label="Email HTML"
                  value={html}
                  onChange={(e) => setHtml(e.target.value)}
                  rows={14}
                  className="border-line-strong bg-surface block w-full border border-b-0 p-3 font-mono text-xs outline-none"
                />
                <iframe
                  title="Email preview"
                  sandbox=""
                  srcDoc={doc}
                  className="block h-[32rem] w-full rounded-b-xl border-0 bg-white"
                />
              </div>
            ) : view === "preview" ? (
              <iframe
                title="Email preview"
                sandbox=""
                srcDoc={doc}
                className="block h-[calc(100dvh-16rem)] min-h-[32rem] w-full rounded-b-xl border-0 bg-white shadow-2xl"
              />
            ) : (
              <div
                className="email-paper rounded-b-xl bg-white px-6 pt-8 pb-2 shadow-[0_20px_60px_rgba(0,0,0,.55)] sm:px-8"
                onClick={(e) => {
                  if (e.target === e.currentTarget) setSelected(null);
                }}
                onDragOver={(e) => drag && e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  if (drag && over === null) dropAt(blocks.length);
                }}
              >
                {blocks.length === 0 && (
                  <div className="rounded-lg border-2 border-dashed border-neutral-300 p-8 text-center text-sm text-neutral-500">
                    Drag a block here, or pick one on the left.
                  </div>
                )}
                {blocks.map((b, i) => (
                  <div key={b.id}>
                    <DropZone
                      active={!!drag}
                      on={over === i}
                      onOver={() => setOver(i)}
                      onDrop={() => dropAt(i)}
                    />
                    <CanvasBlock
                      b={b}
                      i={i}
                      count={blocks.length}
                      selected={selected === b.id}
                      dragging={drag?.kind === "move" && drag.from === i}
                      onSelect={() => setSelected(b.id)}
                      update={(p, key) => update(b.id, p, key)}
                      move={(d) => moveTo(i, i + d)}
                      duplicate={() => duplicate(i)}
                      remove={() => remove(b.id)}
                      onDragStart={() => setDrag({ kind: "move", from: i })}
                      onDragEnd={() => {
                        setDrag(null);
                        setOver(null);
                      }}
                      textRef={(el) => {
                        textRefs.current.set(b.id, el);
                      }}
                      textEl={() => textRefs.current.get(b.id) ?? null}
                    />
                  </div>
                ))}
                <DropZone
                  active={!!drag}
                  on={over === blocks.length}
                  onOver={() => setOver(blocks.length)}
                  onDrop={() => dropAt(blocks.length)}
                />
                <AddMenu onPick={(k) => insert(k, blocks.length)} />
                <p className="mt-6 border-t border-neutral-200 pt-3 pb-3 text-xs text-neutral-500">
                  {FOOTER.en.why} <u>{FOOTER.en.link}</u>
                </p>
              </div>
            )}
          </div>
        </main>

        {/* Right: settings */}
        <aside className="border-line min-h-0 overflow-y-auto border-t lg:border-t-0 lg:border-l">
          {mode === "blocks" && current ? (
            <Inspector
              key={current.id}
              b={current}
              position={`${index + 1} of ${blocks.length}`}
              update={(p, key) => update(current.id, p, key)}
              images={images}
              onUploaded={(img) => {
                setImages((l) => [img, ...l]);
                update(current.id, { url: img.url } as Partial<Block>);
              }}
              close={() => setSelected(null)}
            />
          ) : (
            <EmailPanel
              mode={mode}
              subject={subject}
              preheader={preheader}
              onHtml={() => {
                setHtml(renderBlocks(blocks));
                setMode("html");
                setSelected(null);
              }}
              confirmBlocks={confirmBlocks}
              setConfirmBlocks={setConfirmBlocks}
              onBlocks={() => {
                h.set(() => STARTER_BLOCKS());
                setMode("blocks");
                setConfirmBlocks(false);
              }}
            />
          )}
          {mode === "blocks" && (
            <section className="border-line border-t p-4">
              <h3 className="flex items-center gap-2 text-sm font-semibold">
                {problems.length ? (
                  <CircleAlert className="text-danger size-4" />
                ) : (
                  <CircleCheck className="text-ok size-4" />
                )}
                Checks
              </h3>
              <ul className="mt-2 space-y-1.5 text-xs">
                {problems.map((x) => (
                  <li key={x.b.id}>
                    <button
                      type="button"
                      onClick={() => setSelected(x.b.id)}
                      className="text-danger cursor-pointer text-left underline-offset-2 hover:underline"
                    >
                      {BLOCK_LABEL[x.b.type]} {x.i + 1}: {x.p}
                    </button>
                  </li>
                ))}
                <Check
                  ok={!!subject.trim()}
                  text={subject.trim() ? "Subject written" : "Write a subject"}
                />
                <Check
                  ok={!!preheader.trim()}
                  soft
                  text={
                    preheader.trim()
                      ? "Preview text written"
                      : "Preview text is empty (optional)"
                  }
                />
                <Check ok text="Unsubscribe link is added for you" />
                {problems.length === 0 && (
                  <Check ok text="Every block is complete" />
                )}
              </ul>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}

function Check({
  ok,
  soft,
  text,
}: {
  ok: boolean;
  soft?: boolean;
  text: string;
}) {
  return (
    <li
      className={`flex items-center gap-1.5 ${ok ? "text-ink-muted" : soft ? "text-ink-subtle" : "text-danger"}`}
    >
      <span aria-hidden className={ok ? "text-ok" : ""}>
        {ok ? "✓" : "•"}
      </span>
      {text}
    </li>
  );
}

function DropZone({
  active,
  on,
  onOver,
  onDrop,
}: {
  active: boolean;
  on: boolean;
  onOver: () => void;
  onDrop: () => void;
}) {
  if (!active) return null;
  return (
    <div
      className="relative -my-2 h-4"
      onDragOver={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onOver();
      }}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onDrop();
      }}
    >
      <span
        className={`absolute inset-x-0 top-1/2 h-0.5 -translate-y-1/2 rounded transition-colors ${on ? "bg-[#4f86c6]" : "bg-transparent"}`}
      />
    </div>
  );
}

function AddMenu({ onPick }: { onPick: (k: Kind) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(ref, open, close);
  return (
    <div ref={ref} className="relative mt-2 flex justify-center">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex cursor-pointer items-center gap-1.5 rounded-full border border-dashed border-neutral-300 px-3 py-1 text-xs font-medium text-neutral-500 hover:border-neutral-400 hover:text-neutral-700"
      >
        <Plus className="size-3.5" /> Add block
      </button>
      {open && (
        <div className="border-line-strong bg-surface-muted text-ink absolute top-full z-20 mt-2 grid w-64 grid-cols-2 gap-1 rounded-xl border p-1.5 shadow-2xl">
          {PALETTE.map((p) => (
            <button
              key={p.kind}
              type="button"
              onClick={() => {
                onPick(p.kind);
                setOpen(false);
              }}
              className="hover:bg-surface-sunken flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] [&_svg]:size-4"
            >
              <span className="text-ink-muted flex w-4 justify-center">
                {p.icon}
              </span>
              {p.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function CanvasBlock({
  b,
  i,
  count,
  selected,
  dragging,
  onSelect,
  update,
  move,
  duplicate,
  remove,
  onDragStart,
  onDragEnd,
  textRef,
  textEl,
}: {
  b: Block;
  i: number;
  count: number;
  selected: boolean;
  dragging: boolean;
  onSelect: () => void;
  update: (p: Partial<Block>, key?: string) => void;
  move: (d: -1 | 1) => void;
  duplicate: () => void;
  remove: () => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  textRef: (el: HTMLDivElement | null) => void;
  textEl: () => HTMLDivElement | null;
}) {
  const align = "align" in b && b.align === "center" ? "center" : "left";
  const color =
    (b.type === "heading" || b.type === "text") &&
    b.color &&
    TEXT_COLORS[b.color].hex
      ? TEXT_COLORS[b.color].hex
      : undefined;
  const textBoxRef = useRef<HTMLDivElement | null>(null);
  const problem = blockProblem(b);
  const tool =
    "inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-ink-muted hover:bg-surface-sunken hover:text-ink disabled:cursor-default disabled:opacity-30 [&_svg]:size-4";

  let content: React.ReactNode;
  switch (b.type) {
    case "heading":
      content = (
        <h2 style={{ textAlign: align, color }}>
          <PlainText
            value={b.text}
            onChange={(text) => update({ text }, `t-${b.id}`)}
            onFocus={onSelect}
            label="Heading"
            placeholder="Write a heading"
            className="block"
          />
        </h2>
      );
      break;
    case "text":
      content = (
        <RichText
          value={b.text}
          onChange={(text) => update({ text }, `t-${b.id}`)}
          onFocus={onSelect}
          style={{ textAlign: align, color, minHeight: 24 }}
          editorRef={{
            get current() {
              return textBoxRef.current;
            },
            set current(el: HTMLDivElement | null) {
              textBoxRef.current = el;
              textRef(el);
            },
          }}
        />
      );
      break;
    case "button": {
      const c = BUTTON_COLORS[b.color];
      content = (
        <div style={{ textAlign: align, margin: "8px 0 24px" }}>
          <span
            style={{
              display: "inline-block",
              background: c.bg,
              color: c.fg,
              padding: "12px 22px",
              borderRadius: 8,
              fontWeight: 600,
            }}
          >
            <PlainText
              value={b.label}
              onChange={(label) => update({ label }, `t-${b.id}`)}
              onFocus={onSelect}
              label="Button words"
              placeholder="Button words"
            />
          </span>
        </div>
      );
      break;
    }
    case "image":
      content = b.url ? (
        <div
          className="pointer-events-none"
          dangerouslySetInnerHTML={{ __html: renderBlock(b) }}
        />
      ) : (
        <div className="mb-4 flex h-36 flex-col items-center justify-center gap-1.5 rounded-lg border-2 border-dashed border-neutral-300 bg-neutral-50 text-sm text-neutral-500">
          <ImagePlus className="size-6" />
          Choose an image on the right
        </div>
      );
      break;
    default:
      content = (
        <div
          className="pointer-events-none"
          dangerouslySetInnerHTML={{ __html: renderBlock(b) }}
        />
      );
  }

  return (
    <div
      id={`blk-${b.id}`}
      onMouseDown={(e) => {
        if (!(e.target as HTMLElement).isContentEditable) onSelect();
      }}
      className={`group/blk relative -mx-3 rounded-md border-[1.5px] px-3 pt-1 transition-colors ${dragging ? "opacity-40" : ""} ${selected ? "border-[#4f86c6] bg-[#4f86c6]/[.04]" : problem ? "border-dashed border-red-300" : "border-transparent hover:border-dashed hover:border-[#4f86c6]/50"} ${b.type === "spacer" ? "min-h-4" : ""}`}
    >
      {selected && b.type === "text" && <FormatBar el={textEl} />}
      {selected && (
        <span className="absolute -bottom-[21px] left-[-1.5px] z-10 rounded-b-md bg-[#4f86c6] px-2 py-0.5 text-[11px] font-semibold text-white">
          {BLOCK_LABEL[b.type]}
        </span>
      )}
      <div
        className={`border-line-strong bg-surface-muted absolute top-0 -right-12 z-10 flex-col gap-0.5 rounded-lg border p-0.5 shadow-xl ${selected ? "flex" : "hidden group-hover/blk:flex"}`}
      >
        <span
          draggable
          onDragStart={(e) => {
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("text/plain", b.id);
            onDragStart();
          }}
          onDragEnd={onDragEnd}
          title="Drag to move"
          aria-hidden
          className={`${tool} cursor-grab`}
        >
          <GripVertical />
        </span>
        <button
          type="button"
          className={tool}
          disabled={i === 0}
          onClick={() => move(-1)}
          aria-label="Move up"
          title="Move up"
        >
          <ChevronUp />
        </button>
        <button
          type="button"
          className={tool}
          disabled={i === count - 1}
          onClick={() => move(1)}
          aria-label="Move down"
          title="Move down"
        >
          <ChevronDown />
        </button>
        <button
          type="button"
          className={tool}
          onClick={duplicate}
          aria-label="Duplicate"
          title="Duplicate"
        >
          <Copy />
        </button>
        <button
          type="button"
          className={`${tool} hover:!text-danger`}
          onClick={remove}
          aria-label="Remove"
          title="Remove"
        >
          <Trash2 />
        </button>
      </div>
      {content}
    </div>
  );
}

// The floating bar over a selected text block.
function FormatBar({ el }: { el: () => HTMLDivElement | null }) {
  const [linking, setLinking] = useState(false);
  const [url, setUrl] = useState("https://");
  const saved = useRef<Range | null>(null);
  const keep = (e: React.MouseEvent) => e.preventDefault(); // keep the selection
  const run = (fn: () => void) => {
    const box = el();
    if (!box) return;
    if (!box.contains(document.activeElement)) box.focus();
    fn();
    box.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const b =
    "inline-flex h-7 min-w-7 cursor-pointer items-center justify-center gap-1 rounded-md px-1.5 text-[13px] text-ink hover:bg-surface-sunken [&_svg]:size-3.5";
  return (
    <div
      role="toolbar"
      aria-label="Text formatting"
      className="border-line-strong bg-surface-muted text-ink absolute -top-11 right-0 z-20 flex items-center gap-0.5 rounded-lg border p-0.5 font-sans shadow-xl"
      onMouseDown={(e) => e.stopPropagation()}
    >
      {linking ? (
        <>
          <input
            autoFocus
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                (
                  e.currentTarget.nextElementSibling as HTMLButtonElement
                )?.click();
              }
            }}
            aria-label="Link address"
            className="bg-surface h-7 w-56 rounded-md px-2 text-[13px] outline-none"
          />
          <button
            type="button"
            className={b}
            onClick={() => {
              const ok = /^(https:\/\/\S+|mailto:\S+)$/.test(url.trim());
              const box = el();
              if (ok && box && saved.current) {
                box.focus();
                const s = window.getSelection();
                s?.removeAllRanges();
                s?.addRange(saved.current);
                run(() => format.link(url.trim()));
              }
              setLinking(false);
            }}
          >
            Add link
          </button>
          <button
            type="button"
            className={b}
            onClick={() => setLinking(false)}
            aria-label="Cancel"
          >
            <X />
          </button>
        </>
      ) : (
        <>
          <button
            type="button"
            className={b}
            onMouseDown={keep}
            onClick={() => run(format.bold)}
            aria-label="Bold"
            title="Bold"
          >
            <Bold />
          </button>
          <button
            type="button"
            className={b}
            onMouseDown={keep}
            onClick={() => run(format.italic)}
            aria-label="Italic"
            title="Italic"
          >
            <Italic />
          </button>
          <button
            type="button"
            className={b}
            onMouseDown={keep}
            onClick={() => {
              const s = window.getSelection();
              const box = el();
              if (!s?.rangeCount || !box?.contains(s.anchorNode)) return;
              if (s.isCollapsed) return;
              saved.current = s.getRangeAt(0).cloneRange();
              setUrl("https://");
              setLinking(true);
            }}
            aria-label="Link"
            title="Select words, then add a link"
          >
            <LinkIcon />
          </button>
          <button
            type="button"
            className={b}
            onMouseDown={keep}
            onClick={() => run(format.list)}
            aria-label="Bullet list"
            title="Bullet list"
          >
            <List />
          </button>
          <span className="bg-line-strong mx-0.5 h-4 w-px" />
          <button
            type="button"
            className={`${b} text-ink-muted`}
            onMouseDown={keep}
            onClick={() => run(format.name)}
            title="Insert the person's name"
          >
            <User /> Name
          </button>
        </>
      )}
    </div>
  );
}

const lbl = "text-ink-muted text-[13px]";

function Seg<T extends string | number>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: [T, string][];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="bg-surface-muted inline-flex gap-0.5 rounded-lg p-0.5"
    >
      {options.map(([v, l]) => (
        <button
          key={String(v)}
          type="button"
          aria-pressed={value === v}
          onClick={() => onChange(v)}
          className={`h-7 cursor-pointer rounded-md px-2.5 text-xs font-medium ${value === v ? "bg-surface-sunken text-ink shadow-sm" : "text-ink-muted hover:text-ink"}`}
        >
          {l}
        </button>
      ))}
    </div>
  );
}

function Row({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className={lbl}>{label}</span>
      {children}
    </div>
  );
}

function Inspector({
  b,
  position,
  update,
  images,
  onUploaded,
  close,
}: {
  b: Block;
  position: string;
  update: (p: Partial<Block>, key?: string) => void;
  images: PickerImage[];
  onUploaded: (img: PickerImage) => void;
  close: () => void;
}) {
  const input = `${field} w-full`;
  const alignRow =
    "align" in b ? (
      <Row label="Alignment">
        <Seg
          label="Alignment"
          value={b.align}
          options={[
            ["left", "Left"],
            ["center", "Centre"],
          ]}
          onChange={(align) => update({ align } as Partial<Block>)}
        />
      </Row>
    ) : null;
  const colourRow =
    b.type === "heading" || b.type === "text" ? (
      <Row label="Colour">
        <div role="group" aria-label="Text colour" className="flex gap-1.5">
          {(Object.keys(TEXT_COLORS) as TextColor[]).map((k) => (
            <button
              key={k}
              type="button"
              title={TEXT_COLORS[k].label}
              aria-label={TEXT_COLORS[k].label}
              aria-pressed={(b.color ?? "default") === k}
              onClick={() => update({ color: k } as Partial<Block>)}
              className={`size-6 cursor-pointer rounded-full border-2 border-[var(--surface-raised)] ${(b.color ?? "default") === k ? "ring-2 ring-[#4f86c6]" : "ring-line-strong ring-1"}`}
              style={{ background: TEXT_COLORS[k].hex || "#1d1d1f" }}
            />
          ))}
        </div>
      </Row>
    ) : null;

  return (
    <section className="space-y-4 p-4">
      <div className="flex items-center gap-2">
        <span className="text-ink-muted [&_svg]:size-4">{ICON[b.type]}</span>
        <h3 className="text-sm font-semibold">
          {b.type === "image" && b.url === LOGO_URL
            ? "LEAD logo"
            : BLOCK_LABEL[b.type]}
        </h3>
        <span className="text-ink-subtle ml-auto text-xs">{position}</span>
        <button
          type="button"
          onClick={close}
          aria-label="Close"
          className="text-ink-muted hover:text-ink cursor-pointer [&_svg]:size-4"
        >
          <X />
        </button>
      </div>

      {b.type === "text" && (
        <>
          {alignRow}
          {colourRow}
          <p className="text-ink-subtle text-xs leading-relaxed">
            Type on the email. Select words for bold, italic or a link. Press
            Enter for a new paragraph, Shift+Enter for a new line. The
            person&apos;s name shows as {SAMPLE_NAME} in the preview.
          </p>
        </>
      )}

      {b.type === "heading" && (
        <>
          {alignRow}
          {colourRow}
          <p className="text-ink-subtle text-xs">
            Type the heading on the email.
          </p>
        </>
      )}

      {b.type === "button" && (
        <>
          <label className="block">
            <span className={lbl}>Words</span>
            <input
              value={b.label}
              maxLength={80}
              onChange={(e) => update({ label: e.target.value }, `l-${b.id}`)}
              className={`${input} mt-1`}
            />
          </label>
          <label className="block">
            <span className={lbl}>Link</span>
            <input
              value={b.href}
              placeholder="https://"
              onChange={(e) => update({ href: e.target.value }, `h-${b.id}`)}
              className={`${input} mt-1`}
            />
          </label>
          {alignRow}
          <div>
            <span className={lbl}>Colour</span>
            <div
              role="group"
              aria-label="Button colour"
              className="mt-1.5 grid grid-cols-3 gap-1.5"
            >
              {(Object.keys(BUTTON_COLORS) as ButtonColor[]).map((k) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={b.color === k}
                  onClick={() => update({ color: k })}
                  className={`flex h-9 cursor-pointer items-center justify-center rounded-lg text-[11px] font-semibold ${b.color === k ? "ring-2 ring-[#4f86c6] ring-offset-2 ring-offset-[var(--surface-raised)]" : ""}`}
                  style={{
                    background: BUTTON_COLORS[k].bg,
                    color: BUTTON_COLORS[k].fg,
                  }}
                >
                  {BUTTON_COLORS[k].label}
                </button>
              ))}
            </div>
          </div>
        </>
      )}

      {b.type === "image" && (
        <>
          {b.url && (
            // eslint-disable-next-line @next/next/no-img-element -- the chosen image
            <img
              src={b.url}
              alt=""
              className="border-line max-h-32 w-full rounded-lg border bg-white object-contain"
            />
          )}
          <div>
            <div className="flex items-center justify-between">
              <span className={lbl}>Image library</span>
              <UploadButton label="Upload" onUploaded={onUploaded} />
            </div>
            {images.length === 0 ? (
              <p className="text-ink-subtle mt-2 text-xs">
                The library is empty. Upload an image to use it.
              </p>
            ) : (
              <ul className="mt-2 grid max-h-44 grid-cols-4 gap-1.5 overflow-y-auto pr-1">
                {images.map((img) => (
                  <li key={img.id}>
                    <button
                      type="button"
                      title={img.name || "Image"}
                      onClick={() => update({ url: img.url })}
                      className={`block aspect-square w-full cursor-pointer overflow-hidden rounded-md border-2 bg-white ${b.url === img.url ? "border-[#4f86c6]" : "border-transparent"}`}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element -- library thumbnail */}
                      <img
                        src={img.url}
                        alt={img.name}
                        className="h-full w-full object-cover"
                      />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-ink-subtle mt-1 text-xs">
              Shared with the Social planner.
            </p>
          </div>
          <label className="block">
            <span className={lbl}>Or an image address</span>
            <input
              value={b.url}
              placeholder="https://"
              onChange={(e) => update({ url: e.target.value }, `u-${b.id}`)}
              className={`${input} mt-1`}
            />
          </label>
          <label className="block">
            <span className={lbl}>
              Description (shown if it doesn&apos;t load)
            </span>
            <input
              value={b.alt}
              maxLength={300}
              onChange={(e) => update({ alt: e.target.value }, `a-${b.id}`)}
              className={`${input} mt-1`}
            />
          </label>
          <div>
            <span className={lbl}>Width</span>
            <div className="mt-1.5">
              <Seg
                label="Image width"
                value={b.width ?? 0}
                options={[
                  [56, "Logo"],
                  [150, "S"],
                  [300, "M"],
                  [480, "L"],
                  [0, "Full"],
                ]}
                onChange={(w) =>
                  update({ width: w || undefined } as Partial<Block>)
                }
              />
            </div>
          </div>
          <label className="block">
            <span className={lbl}>Link when clicked (optional)</span>
            <input
              value={b.href}
              placeholder="https://"
              onChange={(e) => update({ href: e.target.value }, `h-${b.id}`)}
              className={`${input} mt-1`}
            />
          </label>
        </>
      )}

      {b.type === "spacer" && (
        <Row label="Height">
          <Seg
            label="Space size"
            value={b.size}
            options={SPACER_SIZES.map(
              (n) =>
                [n, n === 16 ? "Small" : n === 32 ? "Medium" : "Large"] as [
                  16 | 32 | 48,
                  string,
                ],
            )}
            onChange={(size) => update({ size })}
          />
        </Row>
      )}

      {b.type === "divider" && (
        <p className="text-ink-subtle text-xs">
          A thin line between parts of the email.
        </p>
      )}

      {blockProblem(b) && (
        <p className="border-danger/40 bg-danger/10 text-danger rounded-lg border px-3 py-2 text-xs">
          {blockProblem(b)}
        </p>
      )}
    </section>
  );
}

function EmailPanel({
  mode,
  subject,
  preheader,
  onHtml,
  onBlocks,
  confirmBlocks,
  setConfirmBlocks,
}: {
  mode: "blocks" | "html";
  subject: string;
  preheader: string;
  onHtml: () => void;
  onBlocks: () => void;
  confirmBlocks: boolean;
  setConfirmBlocks: (v: boolean) => void;
}) {
  return (
    <section className="space-y-4 p-4">
      <h3 className="text-sm font-semibold">Email</h3>
      <div className="space-y-2 text-xs">
        <div className="flex justify-between">
          <span className={lbl}>Subject length</span>
          <span
            className={subject.length > 60 ? "text-warning" : "text-ink-muted"}
          >
            {subject.length} characters
          </span>
        </div>
        <div className="flex justify-between">
          <span className={lbl}>Preview text length</span>
          <span
            className={
              preheader.length > 90 ? "text-warning" : "text-ink-muted"
            }
          >
            {preheader.length} characters
          </span>
        </div>
        <p className="text-ink-subtle">
          Phones often cut a subject after about 40 to 60 characters, so put the
          important words first. This is a rough guide, not a rule.
        </p>
      </div>
      {mode === "blocks" ? (
        <p className="text-ink-subtle text-xs leading-relaxed">
          Click a block on the email to change it. Use the bar on its right to
          move, copy or remove it.
        </p>
      ) : null}
      <div className="border-line border-t pt-4">
        {mode === "blocks" ? (
          <button
            type="button"
            onClick={onHtml}
            className="text-ink-muted hover:text-ink inline-flex cursor-pointer items-center gap-1.5 text-xs underline-offset-2 hover:underline"
          >
            <Code className="size-3.5" /> Edit as HTML instead
          </button>
        ) : confirmBlocks ? (
          <p className="text-xs">
            Start over with blocks? The HTML is replaced.{" "}
            <button
              type="button"
              onClick={onBlocks}
              className="text-danger cursor-pointer font-medium underline"
            >
              Yes, start over
            </button>{" "}
            <button
              type="button"
              onClick={() => setConfirmBlocks(false)}
              className="text-ink-muted cursor-pointer underline"
            >
              Keep HTML
            </button>
          </p>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmBlocks(true)}
            className="text-ink-muted hover:text-ink inline-flex cursor-pointer items-center gap-1.5 text-xs underline-offset-2 hover:underline"
          >
            <Layers className="size-3.5" /> Use the block editor
          </button>
        )}
      </div>
    </section>
  );
}
