"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { fromRuns, marksToHtml, type Run } from "@/lib/deals/message-marks";

const YELLOW = "rgb(255, 255, 0)";
// The box's own colour takes yellow off, also for words typed next.
const WHITE = "rgb(255, 255, 255)";

// What the box shows, as marked text.
function read(root: HTMLElement): string {
  const runs: Run[] = [];
  const add = (text: string, yellow = false, bold = false) =>
    runs.push({ text, yellow, bold });
  const walk = (node: Node, yellow: boolean) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const parent = node.parentElement as HTMLElement;
      add(
        (node.textContent ?? "").replace(/\u00a0/g, " "),
        yellow,
        Number(getComputedStyle(parent).fontWeight) >= 600,
      );
    } else if (node instanceof HTMLElement) {
      if (node.tagName === "BR") return add("\n");
      // Phone keyboards may start a new line with a block of its own.
      const last = runs.at(-1);
      if (/^(DIV|P)$/.test(node.tagName) && last && !last.text.endsWith("\n"))
        add("\n");
      // The nearest colour is the one on screen.
      const own = node.style.backgroundColor;
      const on = own === YELLOW || (yellow && own !== WHITE);
      node.childNodes.forEach((n) => walk(n, on));
    }
  };
  root.childNodes.forEach((n) => walk(n, false));
  return fromRuns(runs).trimEnd();
}

// The email's message, typed on white as the customer sees it, with yellow and
// bold only.
export function MessageBox({
  id,
  value,
  onChange,
  disabled,
  labelledBy,
  describedBy,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  labelledBy: string;
  describedBy: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const shown = useRef<string | null>(null);
  // Rewritten only when the value changed from outside, so the cursor stays put.
  useLayoutEffect(() => {
    if (!ref.current || shown.current === value) return;
    ref.current.innerHTML = marksToHtml(value);
    shown.current = value;
  }, [value]);

  // A phone's or Mac's own menu can't add what the email would not have.
  useEffect(() => {
    const el = ref.current;
    const stop = (e: InputEvent) => {
      if (/^format(?!Bold|BackColor|Remove)/.test(e.inputType))
        e.preventDefault();
    };
    el?.addEventListener("beforeinput", stop);
    return () => el?.removeEventListener("beforeinput", stop);
  }, []);

  function format(command: "bold" | "hiliteColor") {
    ref.current?.focus();
    document.execCommand("styleWithCSS", false, "true");
    const yellow = document.queryCommandValue("backColor") === YELLOW;
    document.execCommand(
      command,
      false,
      command === "bold" ? undefined : yellow ? WHITE : YELLOW,
    );
  }

  return (
    <div className="space-y-2">
      <div role="group" aria-label="Mark words" className="flex gap-2">
        {(
          [
            ["Highlight", "hiliteColor"],
            ["Bold", "bold"],
          ] as const
        ).map(([label, command]) => (
          <Button
            key={command}
            type="button"
            variant="outline"
            disabled={disabled}
            // Keeps the words selected.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => format(command)}
          >
            {label}
          </Button>
        ))}
      </div>
      <div
        ref={ref}
        id={id}
        role="textbox"
        aria-multiline="true"
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        aria-disabled={disabled}
        contentEditable={!disabled}
        suppressContentEditableWarning
        spellCheck
        className="border-line-strong focus-visible:outline-focus-ring h-96 w-full resize-y overflow-y-auto rounded-md border bg-white p-3 font-[Arial,sans-serif] text-sm font-normal whitespace-pre-wrap text-[#222] focus-visible:outline-2 focus-visible:outline-offset-2"
        onInput={(e) => {
          const typed = read(e.currentTarget);
          shown.current = typed;
          onChange(typed);
        }}
        onKeyDown={(e) => {
          // Enter also picks a word while typing Chinese (229 in Safari).
          if (
            e.key === "Enter" &&
            !e.nativeEvent.isComposing &&
            e.keyCode !== 229
          ) {
            e.preventDefault();
            document.execCommand("insertLineBreak");
          }
          // No italics or underline: the email would not have them.
          if ((e.ctrlKey || e.metaKey) && /^[iu]$/i.test(e.key))
            e.preventDefault();
        }}
        onPaste={(e) => {
          e.preventDefault();
          const text = e.clipboardData
            .getData("text/plain")
            .replace(/\r\n?/g, "\n");
          // Escaped by marksToHtml: the words only.
          document.execCommand("insertHTML", false, marksToHtml(text));
        }}
        onDrop={(e) => e.preventDefault()}
      />
    </div>
  );
}
