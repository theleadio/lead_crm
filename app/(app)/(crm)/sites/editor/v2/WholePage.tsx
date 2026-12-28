"use client";

// The canvas for a page that is one "whole page" HTML block. Visitors get that
// code and none of the other blocks (serve.ts), so the editor shows the same:
// the saved draft, from the preview route. The frame is sandboxed, so nothing in
// it can be clicked to edit; the button above it opens the code instead.
import type { Page } from "@/lib/sales/sites/tree";
import { DEV_W, type Dev } from "./types";

// The block the live page uses (embed.ts fullPageBlock, which is server code).
export function wholePageBlock(
  page: Page,
): { id: string; html: string } | null {
  for (const s of page.sections)
    for (const r of s.rows)
      for (const c of r.cols)
        for (const e of c.els) {
          if (e.type !== "embed") continue;
          const p = e.props as { mode: string; html: string; full?: boolean };
          if (p.mode === "html" && p.full && p.html.trim())
            return { id: e.id, html: p.html };
        }
  return null;
}

export default function WholePage({
  pageId,
  savedHtml,
  dev,
  readOnly,
  onEditCode,
}: {
  pageId: string;
  savedHtml: string; // the frame reloads when the saved code changes
  dev: Dev;
  readOnly: boolean;
  onEditCode: () => void;
}) {
  return (
    <div
      className="frame whole"
      style={{ width: `min(${DEV_W[dev]}px, 100%)` }}
    >
      <div className="wholebar">
        <span>
          This page is one custom design. Other blocks on it are not shown to
          visitors.
        </span>
        {!readOnly && (
          <button type="button" onClick={onEditCode}>
            Edit the design’s code
          </button>
        )}
      </div>
      <iframe
        key={savedHtml}
        title="Page design"
        src={`/sites/preview/${pageId}?thumb=1`}
        sandbox="allow-scripts"
      />
    </div>
  );
}
